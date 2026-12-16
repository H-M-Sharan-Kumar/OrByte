import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe,
  Patch, Post, Put, Query,
} from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import { z } from 'zod';
import { AcademicModule, AcademicService, type Ctx } from '../academic/academic.module.js';
import { isoDate } from '../academic/schedule.js';
import { usnResolver } from '../attendance/parser.js';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../prisma/client.js';

const mark = z.number().finite().nonnegative().nullable();
const createSchema = z
  .object({
    allocationId: z.string().uuid(),
    name: z.string().trim().min(1).max(100),
    type: z.enum(['INTERNAL', 'ASSIGNMENT', 'QUIZ', 'LAB', 'OTHER']),
    maxMarks: z.number().positive().max(1000),
    passMarks: z.number().nonnegative().max(1000).nullable().optional(),
    decimalPlaces: z.number().int().min(0).max(2).default(0),
  })
  .strict()
  .refine((b) => b.passMarks == null || b.passMarks <= b.maxMarks, { message: 'passMarks cannot exceed maxMarks', path: ['passMarks'] });
const draftSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    entries: z.array(z.object({ studentId: z.string().uuid(), marks: mark, absent: z.boolean() }).strict()).max(1000),
  })
  .strict();
const submitSchema = z.object({ revision: z.number().int().nonnegative(), confirmation: z.literal(true, { message: 'confirmation must be true' }) }).strict();
const importSchema = z.object({ text: z.string().max(20000) }).strict();
const correctSchema = z
  .object({ marks: mark, absent: z.boolean(), version: z.number().int().positive(), reason: z.string().trim().min(5, 'give a reason of at least 5 characters').max(500) })
  .strict();
const listSchema = z.object({ allocationId: z.string().uuid().optional() });

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
const round = (n: number) => Math.round(n * 100) / 100;
const withAllocation = { allocation: { include: { subject: { select: { code: true, name: true } }, teachingGroup: true } } } as const;

@Injectable()
export class MarksService {
  constructor(private readonly academic: AcademicService) {}

  /** The caller's own assessment; anyone else's looks like it does not exist. */
  private async mine(c: Ctx, id: string) {
    const a = await prisma.assessment.findFirst({
      where: { id, institutionId: c.institutionId, allocation: { facultyProfileId: c.facultyId } },
      include: withAllocation,
    });
    if (!a) throw new NotFoundException('Assessment not found.');
    return a;
  }

  private view(a: Prisma.AssessmentGetPayload<{ include: typeof withAllocation }>) {
    return {
      id: a.id, name: a.name, type: a.type, maxMarks: Number(a.maxMarks), passMarks: num(a.passMarks), decimalPlaces: a.decimalPlaces,
      status: a.status, revision: a.revision, submittedAt: a.submittedAt, correctableUntil: a.correctableUntil,
      correctable: a.status === 'SUBMITTED' && !!a.correctableUntil && a.correctableUntil > new Date(),
      allocation: { id: a.allocation.id, subject: a.allocation.subject, group: a.allocation.teachingGroup.name },
    };
  }

  /** Validates one value against the assessment's own configuration, never hardcoded limits. */
  private check(a: { maxMarks: Prisma.Decimal; decimalPlaces: number }, e: { marks: number | null; absent: boolean }, label: string) {
    if (e.absent && e.marks !== null) throw new BadRequestException(`${label}: an absent student cannot have marks.`);
    if (e.marks === null) return;
    if (e.marks > Number(a.maxMarks)) throw new BadRequestException(`${label}: ${e.marks} is more than the maximum of ${Number(a.maxMarks)}.`);
    if (Number(e.marks.toFixed(a.decimalPlaces)) !== e.marks)
      throw new BadRequestException(`${label}: use at most ${a.decimalPlaces} decimal place${a.decimalPlaces === 1 ? '' : 's'}.`);
  }

  async list(session: AuthSession, allocationId?: string) {
    const c = await this.academic.ctx(session);
    const rows = await prisma.assessment.findMany({
      where: { institutionId: c.institutionId, allocation: { facultyProfileId: c.facultyId, active: true }, allocationId },
      include: { ...withAllocation, _count: { select: { marks: true } } },
      orderBy: [{ allocation: { subject: { code: 'asc' } } }, { createdAt: 'asc' }],
    });
    return rows.map((a) => ({ ...this.view(a), entered: a._count.marks }));
  }

  async create(session: AuthSession, body: z.infer<typeof createSchema>) {
    const c = await this.academic.ctx(session);
    const allocation = await prisma.subjectAllocation.findFirst({ where: { id: body.allocationId, institutionId: c.institutionId, facultyProfileId: c.facultyId, active: true } });
    if (!allocation) throw new NotFoundException('Allocation not found.');
    try {
      const a = await prisma.assessment.create({
        data: { ...body, passMarks: body.passMarks ?? null, institutionId: c.institutionId, createdByFacultyId: c.facultyId },
        include: withAllocation,
      });
      return this.view(a);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This class already has an assessment with that name.');
      throw e;
    }
  }

  async get(session: AuthSession, id: string) {
    return this.view(await this.mine(await this.academic.ctx(session), id));
  }

  /** Roster × marks. Students on the roster without a row yet come back empty. */
  async grid(session: AuthSession, id: string) {
    const c = await this.academic.ctx(session);
    const a = await this.mine(c, id);
    const [roster, marks] = await Promise.all([
      this.academic.rosterOf(c, { allocation: a.allocation }),
      prisma.studentMark.findMany({ where: { assessmentId: a.id } }),
    ]);
    const byStudent = new Map(marks.map((m) => [m.studentId, m]));
    return {
      assessment: this.view(a),
      students: roster.map((s) => {
        const m = byStudent.get(s.id);
        return { id: s.id, usn: s.usn, name: s.name, markId: m?.id ?? null, marks: m ? num(m.marks) : null, absent: m?.absent ?? false, version: m?.version ?? null };
      }),
    };
  }

  async saveDraft(session: AuthSession, id: string, body: z.infer<typeof draftSchema>) {
    const c = await this.academic.ctx(session);
    const a = await this.mine(c, id);
    if (a.status !== 'DRAFT') throw new ConflictException('These marks are submitted. Correct individual students instead.');
    const roster = new Set((await this.academic.rosterOf(c, { allocation: a.allocation })).map((s) => s.id));
    const seen = new Set<string>();
    for (const e of body.entries) {
      if (!roster.has(e.studentId)) throw new BadRequestException(`Student ${e.studentId} is not on this class roster.`);
      if (seen.has(e.studentId)) throw new BadRequestException(`Student ${e.studentId} is listed more than once.`);
      seen.add(e.studentId);
      this.check(a, e, `Student ${e.studentId}`);
    }

    await prisma.$transaction(async (tx) => {
      // Optimistic concurrency: a save based on an older revision (another tab, another device) is refused.
      const won = await tx.assessment.updateMany({ where: { id: a.id, status: 'DRAFT', revision: body.revision }, data: { revision: { increment: 1 } } });
      if (won.count !== 1) throw new ConflictException('These marks were changed somewhere else. Reload to get the latest before saving.');
      for (const e of body.entries) {
        if (e.marks === null && !e.absent) await tx.studentMark.deleteMany({ where: { assessmentId: a.id, studentId: e.studentId } });
        else
          await tx.studentMark.upsert({
            where: { assessmentId_studentId: { assessmentId: a.id, studentId: e.studentId } },
            create: { institutionId: c.institutionId, assessmentId: a.id, studentId: e.studentId, marks: e.marks, absent: e.absent, updatedByFacultyId: c.facultyId },
            update: { marks: e.marks, absent: e.absent, updatedByFacultyId: c.facultyId },
          });
      }
    });
    return this.grid(session, id);
  }

  /** Paste preview: "USN-or-suffix mark" per line (AB for absent). Nothing is saved; the client applies the rows to its grid. */
  async importPreview(session: AuthSession, id: string, text: string) {
    const c = await this.academic.ctx(session);
    const a = await this.mine(c, id);
    const resolve = usnResolver(await this.academic.rosterOf(c, { allocation: a.allocation }));
    const rows: { studentId: string; usn: string; name: string; marks: number | null; absent: boolean }[] = [];
    const errors: { line: number; text: string; message: string }[] = [];
    const seen = new Set<string>();
    text.split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      if (!line) return;
      const fail = (message: string) => void errors.push({ line: i + 1, text: line, message });
      const [token, value, ...rest] = line.split(/[\s,;]+/);
      if (!value || rest.length) return fail('Write one USN and one mark per line, e.g. "021 18" or "021 AB".');
      const s = resolve(token);
      if (s === 'invalid') return fail(`${token} is not a USN or a 3-character ending.`);
      if (s === 'ambiguous') return fail(`More than one student ends in ${token}. Use the full USN.`);
      if (!s) return fail(`${token} is not in this class.`);
      if (seen.has(s.id)) return fail(`${s.usn} appears more than once.`);
      const absent = /^(AB|ABS|ABSENT)$/i.test(value);
      if (!absent && !/^\d+(\.\d+)?$/.test(value)) return fail(`"${value}" is not a mark. Use a number or AB.`);
      const marks = absent ? null : Number(value);
      try {
        this.check(a, { marks, absent }, s.usn);
      } catch (e) {
        return fail((e as Error).message);
      }
      seen.add(s.id);
      rows.push({ studentId: s.id, usn: s.usn, name: s.name, marks, absent });
    });
    return { rows, errors };
  }

  async submit(session: AuthSession, id: string, body: z.infer<typeof submitSchema>) {
    const c = await this.academic.ctx(session);
    const a = await this.mine(c, id);
    if (a.status !== 'DRAFT') throw new ConflictException('These marks are already submitted.');
    const roster = await this.academic.rosterOf(c, { allocation: a.allocation });
    const marks = new Map((await prisma.studentMark.findMany({ where: { assessmentId: a.id } })).map((m) => [m.studentId, m]));
    const missing = roster.filter((s) => !marks.has(s.id)).map((s) => s.usn);
    if (missing.length) throw new BadRequestException(`Enter a mark or mark absent for every student first. Missing ${missing.length}: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', …' : ''}.`);

    const institution = await prisma.institution.findUniqueOrThrow({ where: { id: c.institutionId } });
    const submittedAt = new Date();
    const correctableUntil = new Date(submittedAt.getTime() + institution.marksCorrectionDays * 864e5);
    await prisma.$transaction(async (tx) => {
      const won = await tx.assessment.updateMany({ where: { id: a.id, status: 'DRAFT', revision: body.revision }, data: { status: 'SUBMITTED', submittedAt, correctableUntil } });
      if (won.count !== 1) throw new ConflictException('These marks changed since you last loaded them. Reload and check before submitting.');
      const summary = { assessmentId: a.id, allocationId: a.allocationId, name: a.name, students: roster.length, absent: [...marks.values()].filter((m) => m.absent).length };
      await tx.auditLog.create({ data: { institutionId: c.institutionId, actorUserId: session.user.id, action: 'marks.submitted', entityType: 'assessment', entityId: a.id, data: summary } });
      await tx.outboxEvent.create({ data: { institutionId: c.institutionId, type: 'marks.submitted', payload: { ...summary, facultyProfileId: c.facultyId } } });
    });
    return this.grid(session, id);
  }

  private async myMark(c: Ctx, markId: string) {
    const m = await prisma.studentMark.findFirst({
      where: { id: markId, institutionId: c.institutionId, assessment: { allocation: { facultyProfileId: c.facultyId } } },
      include: { assessment: true, versions: { orderBy: { version: 'asc' } } },
    });
    if (!m) throw new NotFoundException('Mark not found.');
    return m;
  }

  /** D2: after submission, one student at a time, with a reason, inside the window. Prior values go to mark_versions. */
  async correct(session: AuthSession, markId: string, body: z.infer<typeof correctSchema>) {
    const c = await this.academic.ctx(session);
    const m = await this.myMark(c, markId);
    const a = m.assessment;
    if (a.status !== 'SUBMITTED') throw new ConflictException('These marks are still a draft. Edit them in the grid.');
    if (!a.correctableUntil || a.correctableUntil <= new Date())
      throw new ConflictException(`The correction window closed${a.correctableUntil ? ` on ${isoDate(a.correctableUntil)}` : ''}. Ask an operator to reopen it.`);
    this.check(a, body, 'Correction');
    if (body.marks === num(m.marks) && body.absent === m.absent) throw new BadRequestException('That is already the recorded mark.');

    await prisma.$transaction(async (tx) => {
      const updated = await tx.studentMark.updateMany({
        where: { id: m.id, version: body.version },
        data: { marks: body.marks, absent: body.absent, version: m.version + 1, updatedByFacultyId: c.facultyId },
      });
      if (updated.count !== 1) throw new ConflictException('This mark was changed by someone else. Reload and try again.');
      await tx.markVersion.create({
        data: { markId: m.id, version: m.version, previousMarks: m.marks, previousAbsent: m.absent, newMarks: body.marks, newAbsent: body.absent, reason: body.reason, changedByFacultyId: c.facultyId },
      });
      const change = { markId: m.id, assessmentId: a.id, studentId: m.studentId, from: { marks: num(m.marks), absent: m.absent }, to: { marks: body.marks, absent: body.absent }, reason: body.reason };
      await tx.auditLog.create({ data: { institutionId: c.institutionId, actorUserId: session.user.id, action: 'marks.corrected', entityType: 'student_mark', entityId: m.id, data: change } });
      await tx.outboxEvent.create({ data: { institutionId: c.institutionId, type: 'marks.corrected', payload: change } });
    });
    return this.history(session, markId);
  }

  async history(session: AuthSession, markId: string) {
    const m = await this.myMark(await this.academic.ctx(session), markId);
    return {
      id: m.id, marks: num(m.marks), absent: m.absent, version: m.version,
      history: m.versions.map((v) => ({
        version: v.version, previous: { marks: num(v.previousMarks), absent: v.previousAbsent }, next: { marks: num(v.newMarks), absent: v.newAbsent }, reason: v.reason, changedAt: v.changedAt,
      })),
    };
  }

  /** Server-side statistics from the assessment's own configuration (pass mark only when one is set). */
  async analytics(session: AuthSession, id: string) {
    const { assessment, students } = await this.grid(session, id);
    const scored = students.flatMap((s) => (s.marks === null ? [] : [s.marks])).sort((x, y) => x - y);
    const mid = scored.length >> 1;
    const pass = assessment.passMarks;
    return {
      assessment,
      students: students.length,
      entered: students.filter((s) => s.markId).length,
      absent: students.filter((s) => s.absent).length,
      average: scored.length ? round(scored.reduce((x, y) => x + y, 0) / scored.length) : null,
      median: scored.length ? (scored.length % 2 ? scored[mid] : round((scored[mid - 1] + scored[mid]) / 2)) : null,
      min: scored[0] ?? null,
      max: scored.at(-1) ?? null,
      belowPass: pass === null ? null : students.filter((s) => s.marks !== null && s.marks < pass).map((s) => ({ id: s.id, usn: s.usn, name: s.name, marks: s.marks })),
    };
  }
}

@Controller()
export class MarksController {
  constructor(private readonly marks: MarksService) {}

  @Get('assessments')
  list(@Session() s: AuthSession, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.marks.list(s, q.allocationId);
  }

  @Post('assessments')
  create(@Session() s: AuthSession, @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>) {
    return this.marks.create(s, body);
  }

  @Get('assessments/:id')
  get(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.marks.get(s, id);
  }

  @Get('assessments/:id/marks')
  grid(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.marks.grid(s, id);
  }

  @Put('assessments/:id/marks/draft')
  saveDraft(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(draftSchema)) body: z.infer<typeof draftSchema>) {
    return this.marks.saveDraft(s, id, body);
  }

  @Post('assessments/:id/marks/import')
  @HttpCode(200) // a preview: nothing is created
  importPreview(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(importSchema)) body: z.infer<typeof importSchema>) {
    return this.marks.importPreview(s, id, body.text);
  }

  @Post('assessments/:id/marks/submit')
  submit(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(submitSchema)) body: z.infer<typeof submitSchema>) {
    return this.marks.submit(s, id, body);
  }

  @Get('assessments/:id/analytics')
  analytics(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.marks.analytics(s, id);
  }

  @Patch('marks/:id')
  correct(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(correctSchema)) body: z.infer<typeof correctSchema>) {
    return this.marks.correct(s, id, body);
  }

  @Get('marks/:id/history')
  history(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.marks.history(s, id);
  }
}

@Module({ imports: [AcademicModule], controllers: [MarksController], providers: [MarksService], exports: [MarksService] })
export class MarksModule {}
