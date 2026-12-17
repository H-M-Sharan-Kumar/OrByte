import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Injectable, Logger, Module, NotFoundException, type OnModuleInit, Param, ParseUUIDPipe, Post, StreamableFile, UnprocessableEntityException } from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import ExcelJS from 'exceljs';
import PptxGenJSModule from 'pptxgenjs';
import { z } from 'zod';
import { AcademicModule, AcademicService } from '../academic/academic.module.js';
import { isoDate, localDate } from '../academic/schedule.js';
import { AttendanceModule, AttendanceService } from '../attendance/attendance.module.js';
import type { AuthSession } from '../auth/auth.js';
import { rateLimiter, ZodPipe } from '../common/http.js';
import { env } from '../config.js';
import type { AiJobKind, Prisma } from '../generated/prisma/client.js';
import { MarksModule, MarksService } from '../marks/marks.module.js';
import { prisma } from '../prisma/client.js';
import { SyllabusModule, SyllabusService } from '../syllabus/syllabus.module.js';
import { abstractFromIndex, citedNumbers, generateJson } from './gemini.js';

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

// ── Excel Studio ─────────────────────────────────────────────────────────────
// Workbooks are built only from these templates over real records; the AI may only pick a template and filters.
const TEMPLATES = {
  'attendance-summary': 'One class: present, held and attendance % for every student over a date range (a day, a month or the whole term).',
  absentees: 'All my classes: every absent student, by date and class, over a date range.',
  'low-attendance': 'Students below an attendance % threshold, in one class or all my classes.',
  consolidated: 'One class: attendance % and the marks of every submitted assessment, one row per student.',
} as const;
type Template = keyof typeof TEMPLATES;
const TEMPLATE_NAME: Record<Template, string> = { 'attendance-summary': 'Attendance summary', absentees: 'Absentees', 'low-attendance': 'Low attendance', consolidated: 'Attendance and marks' };

const excelSpec = z
  .object({
    template: z.enum(Object.keys(TEMPLATES) as [Template, ...Template[]]),
    allocationId: z.string().uuid().optional(),
    from: ymd.optional(),
    to: ymd.optional(),
    threshold: z.number().min(1).max(100).optional(),
  })
  .strict()
  .refine((s) => !['attendance-summary', 'consolidated'].includes(s.template) || s.allocationId, { message: 'choose a class', path: ['allocationId'] })
  .refine((s) => s.template !== 'absentees' || (s.from && s.to), { message: 'choose a date range', path: ['from'] })
  .refine((s) => !s.from || !s.to || s.from <= s.to, { message: '"from" must not be after "to"', path: ['to'] });
type ExcelSpec = z.infer<typeof excelSpec>;

const interpretSchema = z.object({ request: z.string().trim().min(5).max(500) }).strict();
const interpretAnswer = z.object({
  template: z.string().nullable(),
  classNumber: z.number().int().nullable(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  threshold: z.number().nullable(),
  reason: z.string().max(400),
});

// ── Presentation Studio ──────────────────────────────────────────────────────
const outlineRequest = z
  .object({
    topic: z.string().trim().min(3).max(300),
    allocationId: z.string().uuid().optional(),
    researchJobId: z.string().uuid().optional(),
    slideCount: z.number().int().min(3).max(20).default(8),
    audience: z.string().trim().max(120).optional(),
  })
  .strict();
const slide = z.object({ title: z.string().trim().min(1).max(120), bullets: z.array(z.string().trim().min(1).max(300)).min(1).max(8), notes: z.string().max(2000).default('') });
const outline = z.object({ title: z.string().trim().min(1).max(150), slides: z.array(slide).min(1).max(25) });
const presentationJob = outline.extend({ theme: z.enum(['light', 'navy']).default('light'), references: z.array(z.string().max(500)).max(20).default([]) }).strict();

// ── Research Studio ──────────────────────────────────────────────────────────
const researchRequest = z.object({ question: z.string().trim().min(5).max(300) }).strict();
const sourced = z.object({ point: z.string().min(1).max(600), sources: z.array(z.number().int()).min(1) });
const researchAnswer = z.object({ overview: z.string().min(1).max(3000), findings: z.array(sourced).max(12), gaps: z.array(sourced).max(8) });
type Paper = { n: number; title: string; authors: string[]; year: number | null; venue: string | null; url: string | null; doi: string | null; peerReviewed: boolean; abstract: string | null; citedBy: number };

const jobView = (j: { id: string; kind: AiJobKind; status: string; title: string; fileName: string | null; error: string | null; createdAt: Date; finishedAt: Date | null }) => ({
  id: j.id, kind: j.kind, status: j.status, title: j.title, fileName: j.fileName, error: j.error, createdAt: j.createdAt, finishedAt: j.finishedAt,
});

type Output = { result?: Prisma.InputJsonValue; file?: { name: string; type: string; bytes: Buffer } };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
// pptxgenjs ships CJS-style types but its ESM build's default export is the class itself.
const PptxGenJS = PptxGenJSModule as unknown as typeof PptxGenJSModule.default;
const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_').slice(0, 80);

@Injectable()
export class StudioService implements OnModuleInit {
  private readonly log = new Logger('AiStudio');

  constructor(
    private readonly academic: AcademicService,
    private readonly attendance: AttendanceService,
    private readonly marks: MarksService,
    private readonly syllabus: SyllabusService,
  ) {}

  // shortcut: jobs run in this process, so a restart loses running ones; move to a BullMQ worker when Redis arrives (C9).
  async onModuleInit() {
    await prisma.aiJob.updateMany({ where: { status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'FAILED', error: 'Interrupted by a server restart. Start it again.', finishedAt: new Date() } });
  }

  status() {
    return { aiConfigured: Boolean(env.GEMINI_API_KEY), templates: Object.entries(TEMPLATES).map(([id, description]) => ({ id, description })) };
  }

  // Each AI call costs money and quota; cap it per faculty member.
  private readonly allowAi = rateLimiter(40, 60 * 60 * 1000);
  private limit(session: AuthSession) {
    if (!this.allowAi(session.user.id)) throw new HttpException('You have reached the AI Studio limit of 40 requests an hour. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }

  private async start(session: AuthSession, kind: AiJobKind, title: string, input: Prisma.InputJsonValue, work: () => Promise<Output>) {
    this.limit(session);
    const c = await this.academic.ctx(session);
    const job = await prisma.aiJob.create({ data: { institutionId: c.institutionId, facultyProfileId: c.facultyId, kind, title, input } });
    setImmediate(async () => {
      try {
        await prisma.aiJob.update({ where: { id: job.id }, data: { status: 'RUNNING' } });
        const out = await work();
        await prisma.aiJob.update({
          where: { id: job.id },
          data: { status: 'SUCCEEDED', result: out.result, fileName: out.file?.name, fileType: out.file?.type, file: out.file ? new Uint8Array(out.file.bytes) : undefined, finishedAt: new Date() },
        });
      } catch (e) {
        if (!(e instanceof HttpException)) this.log.error(`job ${job.id} failed`, e instanceof Error ? e.stack : String(e));
        const error = e instanceof HttpException ? e.message : 'Something went wrong while generating. Try again.';
        await prisma.aiJob.update({ where: { id: job.id }, data: { status: 'FAILED', error, finishedAt: new Date() } }).catch(() => undefined);
      }
    });
    return jobView(job);
  }

  private async mine(session: AuthSession, id: string) {
    const c = await this.academic.ctx(session);
    const job = await prisma.aiJob.findFirst({ where: { id, facultyProfileId: c.facultyId } });
    if (!job) throw new NotFoundException('Job not found.');
    return job;
  }

  async list(session: AuthSession) {
    const c = await this.academic.ctx(session);
    // shortcut: last 50 only; add paging when someone needs older history.
    const jobs = await prisma.aiJob.findMany({ where: { facultyProfileId: c.facultyId }, orderBy: { createdAt: 'desc' }, take: 50, omit: { file: true, input: true, result: true } });
    return jobs.map(jobView);
  }

  async get(session: AuthSession, id: string) {
    const j = await this.mine(session, id);
    return { ...jobView(j), input: j.input, result: j.result };
  }

  async download(session: AuthSession, id: string) {
    const j = await this.mine(session, id);
    if (!j.file || !j.fileName) throw new NotFoundException('This job has no file.');
    return new StreamableFile(Buffer.from(j.file), { type: j.fileType ?? 'application/octet-stream', disposition: `attachment; filename="${j.fileName}"` });
  }

  // ── Excel ──
  async interpret(session: AuthSession, request: string) {
    this.limit(session);
    const ctx = await this.academic.context(session);
    const c = await this.academic.ctx(session);
    const classes = ctx.allocations.map((a, i) => `${i + 1}. ${a.subject.code} ${a.subject.name}, ${a.group.name}`).join('\n');
    // Only the faculty's own request, template names and class names go to the model: no student data (D10).
    const answer = await generateJson(
      `You map a teacher's request for a spreadsheet to one of these templates. You never produce data yourself.
Templates:
${Object.entries(TEMPLATES).map(([id, d]) => `- ${id}: ${d}`).join('\n')}
The teacher's classes:
${classes || '(none)'}
Today is ${localDate(c.timezone)}. The term runs ${ctx.term.startDate} to ${ctx.term.endDate}.
Request: """${request}"""
Answer JSON: {"template": one template id or null if none fits, "classNumber": number from the class list or null, "from": "YYYY-MM-DD" or null, "to": "YYYY-MM-DD" or null, "threshold": number or null, "reason": one short sentence explaining the choice, or why nothing fits}.
"This month" means the first of this month to today; "the term" means the term dates.`,
      interpretAnswer,
    );
    if (!answer.template) throw new UnprocessableEntityException(answer.reason || 'That request does not match a workbook template.');
    const allocation = answer.classNumber ? ctx.allocations[answer.classNumber - 1] : undefined;
    if (answer.classNumber && !allocation) throw new UnprocessableEntityException('The request named a class that is not yours.');
    const candidate = {
      template: answer.template,
      ...(allocation && { allocationId: allocation.id }),
      ...(answer.from && { from: answer.from }),
      ...(answer.to && { to: answer.to }),
      ...(answer.threshold !== null && { threshold: answer.threshold }),
    };
    const spec = excelSpec.safeParse(candidate);
    if (!spec.success) throw new UnprocessableEntityException(`I could not turn that into a valid workbook: ${spec.error.issues[0]?.message}. Pick the options yourself below.`);
    return { spec: spec.data, explanation: answer.reason };
  }

  async excelJob(session: AuthSession, spec: ExcelSpec) {
    const ctx = await this.academic.context(session);
    const allocation = spec.allocationId ? ctx.allocations.find((a) => a.id === spec.allocationId) : undefined;
    if (spec.allocationId && !allocation) throw new NotFoundException('Allocation not found.');
    const scope = allocation ? `${allocation.subject.code} ${allocation.group.name}` : 'All classes';
    const range = spec.from || spec.to ? ` ${spec.from ?? '…'} to ${spec.to ?? '…'}` : '';
    const title = `${TEMPLATE_NAME[spec.template]} · ${scope}${range}`;
    return this.start(session, 'EXCEL', title, spec, async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Report');
      ws.addRow([title]).font = { bold: true, size: 13 };
      ws.addRow([`Generated ${new Date().toISOString().slice(0, 10)} from OrByte records.`]);
      ws.addRow([]);
      // Plain values only, never formulas, so names cannot inject spreadsheet formulas.
      const rows = await this.excelRows(session, spec, ctx.allocations.map((a) => a.id));
      ws.addRow(rows.header).font = { bold: true };
      for (const r of rows.data) ws.addRow(r);
      if (!rows.data.length) ws.addRow(['No matching records.']);
      ws.columns.forEach((col, i) => (col.width = i === 0 ? 16 : i === 1 ? 28 : 14));
      return { result: { rows: rows.data.length }, file: { name: `${safeName(title)}.xlsx`, type: XLSX, bytes: Buffer.from(await wb.xlsx.writeBuffer()) } };
    });
  }

  private async excelRows(session: AuthSession, spec: ExcelSpec, myAllocations: string[]): Promise<{ header: string[]; data: (string | number)[][] }> {
    const threshold = spec.threshold ?? 75;
    const reg = (allocationId: string) => this.attendance.register(session, { allocationId, from: spec.from, to: spec.to });
    switch (spec.template) {
      case 'attendance-summary': {
        const r = await reg(spec.allocationId!);
        return {
          header: ['USN', 'Name', 'Present', 'Held', 'Attendance %', `Below ${threshold}%`],
          data: r.students.map((s) => [s.usn, s.name, s.present, s.held, s.percentage ?? '', s.percentage !== null && s.percentage < threshold ? 'Yes' : '']),
        };
      }
      case 'low-attendance': {
        const data: (string | number)[][] = [];
        for (const id of spec.allocationId ? [spec.allocationId] : myAllocations) {
          const r = await reg(id);
          for (const s of r.students) if (s.percentage !== null && s.percentage < threshold) data.push([s.usn, s.name, `${r.allocation.subject.code} ${r.allocation.group}`, s.present, s.held, s.percentage]);
        }
        return { header: ['USN', 'Name', 'Class', 'Present', 'Held', 'Attendance %'], data };
      }
      case 'absentees': {
        const c = await this.academic.ctx(session);
        const records = await prisma.attendanceRecord.findMany({
          where: {
            status: 'ABSENT',
            classSession: { institutionId: c.institutionId, allocationId: { in: spec.allocationId ? [spec.allocationId] : myAllocations }, date: { gte: new Date(`${spec.from}T00:00:00Z`), lte: new Date(`${spec.to}T00:00:00Z`) } },
          },
          include: { student: { select: { usn: true, name: true } }, classSession: { include: { allocation: { include: { subject: { select: { code: true } }, teachingGroup: { select: { name: true } } } } } } },
          orderBy: [{ classSession: { date: 'asc' } }, { classSession: { startTime: 'asc' } }, { student: { usn: 'asc' } }],
        });
        return {
          header: ['USN', 'Name', 'Date', 'Time', 'Class'],
          data: records.map((r) => [r.student.usn, r.student.name, isoDate(r.classSession.date), r.classSession.startTime, `${r.classSession.allocation.subject.code} ${r.classSession.allocation.teachingGroup.name}`]),
        };
      }
      case 'consolidated': {
        const r = await reg(spec.allocationId!);
        const assessments = (await this.marks.list(session, spec.allocationId)).filter((a) => a.status === 'SUBMITTED');
        const grids = await Promise.all(assessments.map((a) => this.marks.grid(session, a.id)));
        const marksOf = grids.map((g) => new Map(g.students.map((s) => [s.id, s.absent ? 'Absent' : (s.marks ?? '')])));
        return {
          header: ['USN', 'Name', 'Attendance %', ...assessments.map((a) => `${a.name} (/${a.maxMarks})`)],
          data: r.students.map((s) => [s.usn, s.name, s.percentage ?? '', ...marksOf.map((m) => m.get(s.id) ?? '')]),
        };
      }
    }
  }

  // ── Presentation ──
  async outline(session: AuthSession, body: z.infer<typeof outlineRequest>) {
    this.limit(session);
    let context = '';
    let references: string[] = [];
    if (body.allocationId) {
      const plan = await this.syllabus.plan(session, body.allocationId);
      context += `\nCourse: ${plan.allocation.subject.name}. Approved syllabus units:\n${plan.units.map((u) => `Unit ${u.number}. ${u.title}: ${u.topics.map((t) => t.title).join('; ')}`).join('\n')}`;
    }
    if (body.researchJobId) {
      const job = await this.mine(session, body.researchJobId);
      const papers = ((job.result as { papers?: Paper[] } | null)?.papers ?? []).slice(0, 8);
      if (job.kind !== 'RESEARCH' || !papers.length) throw new UnprocessableEntityException('That research job has no papers to build on.');
      context += `\nBase the content on these papers (abstracts only):\n${papers.map((p) => `[${p.n}] ${p.title} (${p.year ?? 'n.d.'}): ${(p.abstract ?? '').slice(0, 800)}`).join('\n')}`;
      // References come from the verified search results, never from the model.
      references = papers.map((p) => `${p.authors.slice(0, 3).join(', ')}${p.authors.length > 3 ? ' et al.' : ''} (${p.year ?? 'n.d.'}). ${p.title}. ${p.venue ?? ''} ${p.doi ?? p.url ?? ''}`.trim());
    }
    const result = await generateJson(
      `Write a lecture slide outline for an engineering college class.
Topic: """${body.topic}"""
Audience: ${body.audience || 'undergraduate engineering students'}
Exactly ${body.slideCount} content slides (the title slide is added separately).${context}
Each slide: a short title, 3 to 6 concise bullets, and speaker notes of 2 to 4 sentences for the teacher.
Do not cite or name sources, statistics or quotations you were not given.
Answer JSON: {"title": string, "slides": [{"title": string, "bullets": [string], "notes": string}]}`,
      outline,
    );
    return { ...result, references };
  }

  async presentationJob(session: AuthSession, body: z.infer<typeof presentationJob>) {
    return this.start(session, 'PRESENTATION', body.title, body, async () => {
      const brand = { orange: 'F45F00', navy: '1E3D59', graphite: '575757', white: 'FFFFFF' };
      const dark = body.theme === 'navy';
      const pptx = new PptxGenJS();
      pptx.layout = 'LAYOUT_WIDE';
      pptx.title = body.title;
      const cover = pptx.addSlide();
      cover.background = { color: brand.navy };
      cover.addShape('rect', { x: 0.6, y: 3.1, w: 1.2, h: 0.08, fill: { color: brand.orange } });
      cover.addText(body.title, { x: 0.6, y: 1.4, w: 12, h: 1.6, fontSize: 40, bold: true, color: brand.white, fontFace: 'Rethink Sans', valign: 'bottom' });
      const pages = [...body.slides, ...(body.references.length ? [{ title: 'References', bullets: body.references, notes: '' }] : [])];
      for (const s of pages) {
        const page = pptx.addSlide();
        page.background = { color: dark ? brand.navy : brand.white };
        page.addShape('rect', { x: 0.6, y: 1.25, w: 0.8, h: 0.06, fill: { color: brand.orange } });
        page.addText(s.title, { x: 0.6, y: 0.4, w: 12, h: 0.8, fontSize: 28, bold: true, color: dark ? brand.white : brand.navy, fontFace: 'Rethink Sans' });
        page.addText(s.bullets.map((b) => ({ text: b, options: { bullet: true, breakLine: true } })), {
          x: 0.6, y: 1.5, w: 12, h: 5.4, fontSize: s.title === 'References' ? 12 : 20, color: dark ? brand.white : brand.graphite, fontFace: 'Rethink Sans', valign: 'top', paraSpaceAfter: 8,
        });
        if (s.notes) page.addNotes(s.notes);
      }
      const bytes = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
      return { result: { slides: pages.length + 1 }, file: { name: `${safeName(body.title)}.pptx`, type: PPTX, bytes } };
    });
  }

  // ── Research ──
  async researchJob(session: AuthSession, question: string) {
    return this.start(session, 'RESEARCH', question, { question }, async () => {
      const papers = await searchPapers(question);
      const basis = 'Summaries use titles and abstracts only. The full papers were not read.';
      if (!papers.length) return { result: { papers, summary: null, basis, note: 'No papers with abstracts matched. Try broader words.' } };
      if (!env.GEMINI_API_KEY) return { result: { papers, summary: null, basis, note: 'AI is not configured, so only the paper list is shown.' } };
      const summary = await generateJson(
        `You help a teacher review literature. Use ONLY the numbered papers below; cite them as [n]. Never cite a number that is not listed, and never add outside facts.
Question: """${question}"""
Papers:
${papers.map((p) => `[${p.n}] ${p.title} (${p.year ?? 'n.d.'}, ${p.peerReviewed ? 'peer-reviewed' : 'preprint'})\nAbstract: ${(p.abstract ?? '').slice(0, 1500)}`).join('\n\n')}
Answer JSON: {"overview": "one paragraph with [n] citations", "findings": [{"point": string, "sources": [n]}], "gaps": [{"point": "an open question or methodological gap", "sources": [n]}]}`,
        researchAnswer,
      );
      const valid = new Set(papers.map((p) => p.n));
      const cited = [...citedNumbers(summary.overview), ...summary.findings.flatMap((f) => f.sources), ...summary.gaps.flatMap((g) => g.sources)];
      if (cited.some((n) => !valid.has(n))) throw new UnprocessableEntityException('The AI cited a paper that was not in the search results, so the summary was discarded. Try again.');
      return { result: { papers, summary, basis } };
    });
  }
}

/** OpenAlex keyword search, newest relevant works with abstracts first. */
async function searchPapers(question: string): Promise<Paper[]> {
  const url = new URL('/works', env.OPENALEX_BASE_URL);
  url.searchParams.set('search', question);
  url.searchParams.set('filter', 'has_abstract:true');
  url.searchParams.set('per-page', '8');
  url.searchParams.set('select', 'id,display_name,publication_year,doi,type,authorships,primary_location,abstract_inverted_index,cited_by_count');
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new UnprocessableEntityException('The paper search (OpenAlex) did not answer. Try again in a minute.');
  }
  if (!res.ok) throw new UnprocessableEntityException(`The paper search (OpenAlex) returned an error (${res.status}).`);
  type Work = {
    id: string; display_name: string | null; publication_year: number | null; doi: string | null; type: string | null; cited_by_count: number | null;
    authorships?: { author?: { display_name?: string } }[];
    primary_location?: { landing_page_url?: string | null; version?: string | null; source?: { display_name?: string; type?: string } | null } | null;
    abstract_inverted_index?: Record<string, number[]> | null;
  };
  const { results = [] } = (await res.json()) as { results?: Work[] };
  return results
    .filter((w) => w.display_name)
    .map((w, i) => ({
      n: i + 1,
      title: w.display_name!,
      authors: (w.authorships ?? []).map((a) => a.author?.display_name).filter((x): x is string => Boolean(x)),
      year: w.publication_year,
      venue: w.primary_location?.source?.display_name ?? null,
      url: w.primary_location?.landing_page_url ?? w.id,
      doi: w.doi,
      // Preprint servers and repositories are not peer review; OpenAlex marks them by work type or source type.
      peerReviewed: w.type !== 'preprint' && w.primary_location?.source?.type !== 'repository' && w.primary_location?.version !== 'submittedVersion',
      abstract: abstractFromIndex(w.abstract_inverted_index),
      citedBy: w.cited_by_count ?? 0,
    }));
}

@Controller('ai')
export class StudioController {
  constructor(private readonly studio: StudioService) {}

  @Get('status')
  status() {
    return this.studio.status();
  }

  @Post('excel-requests/interpret')
  @HttpCode(200)
  interpret(@Session() s: AuthSession, @Body(new ZodPipe(interpretSchema)) body: z.infer<typeof interpretSchema>) {
    return this.studio.interpret(s, body.request);
  }

  @Post('excel-jobs')
  @HttpCode(202)
  excel(@Session() s: AuthSession, @Body(new ZodPipe(excelSpec)) body: ExcelSpec) {
    return this.studio.excelJob(s, body);
  }

  @Post('presentation-outlines')
  @HttpCode(200)
  outline(@Session() s: AuthSession, @Body(new ZodPipe(outlineRequest)) body: z.infer<typeof outlineRequest>) {
    return this.studio.outline(s, body);
  }

  @Post('presentation-jobs')
  @HttpCode(202)
  presentation(@Session() s: AuthSession, @Body(new ZodPipe(presentationJob)) body: z.infer<typeof presentationJob>) {
    return this.studio.presentationJob(s, body);
  }

  @Post('research-jobs')
  @HttpCode(202)
  research(@Session() s: AuthSession, @Body(new ZodPipe(researchRequest)) body: z.infer<typeof researchRequest>) {
    return this.studio.researchJob(s, body.question);
  }

  @Get('jobs')
  list(@Session() s: AuthSession) {
    return this.studio.list(s);
  }

  @Get('jobs/:id')
  get(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.studio.get(s, id);
  }

  @Get('jobs/:id/download')
  download(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.studio.download(s, id);
  }
}

@Module({ imports: [AcademicModule, AttendanceModule, MarksModule, SyllabusModule], controllers: [StudioController], providers: [StudioService] })
export class StudioModule {}
