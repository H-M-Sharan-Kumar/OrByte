import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));

// One local stand-in for both Gemini and OpenAlex. Every prompt is kept so the test can prove no student data leaves.
const prompts: string[] = [];
let researchCites = [1, 2];
const stub: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (json: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(json));
    if (req.url?.startsWith('/works')) {
      return send({
        results: [
          { id: 'https://openalex.org/W1', display_name: 'Graph learning survey', publication_year: 2024, doi: 'https://doi.org/10.1/x', type: 'article', cited_by_count: 10, authorships: [{ author: { display_name: 'A. Author' } }], primary_location: { landing_page_url: 'https://example.org/1', version: 'publishedVersion', source: { display_name: 'Journal of Graphs', type: 'journal' } }, abstract_inverted_index: { Graphs: [0], help: [1] } },
          { id: 'https://openalex.org/W2', display_name: 'A preprint on graphs', publication_year: 2025, doi: null, type: 'preprint', cited_by_count: 0, authorships: [], primary_location: { landing_page_url: 'https://arxiv.org/abs/2', source: { display_name: 'arXiv', type: 'repository' } }, abstract_inverted_index: { Early: [0], results: [1] } },
        ],
      });
    }
    const prompt = JSON.parse(body).contents[0].parts[0].text as string;
    prompts.push(prompt);
    const classLine = prompt.match(/^(\d+)\. S1 Theory One, CSE 3A$/m);
    const answer = prompt.includes("teacher's request")
      ? prompt.includes('weather')
        ? { template: null, classNumber: null, from: null, to: null, threshold: null, reason: 'That is not about your classes.' }
        : { template: 'attendance-summary', classNumber: prompt.includes('class 99') ? 99 : Number(classLine?.[1]), from: '2026-09-01', to: '2026-09-30', threshold: null, reason: 'Attendance for September.' }
      : prompt.includes('slide outline')
        ? { title: 'Stacks', slides: [{ title: 'What is a stack', bullets: ['LIFO order', 'push and pop'], notes: 'Start with plates.' }] }
        : { overview: `Graphs help [${researchCites[0]}].`, findings: [{ point: 'Early results', sources: [researchCites[1]] }], gaps: [] };
    send({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  });
});
await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
// Read once when config loads, so before the app is imported.
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.GEMINI_BASE_URL = base;
process.env.OPENALEX_BASE_URL = base;

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `ai${Date.now()}`;
const INST = `${tag}-I`;
const PASSWORD = 'correct-horse-battery';
const TERM = 'T1';
const mine = `${tag}-me@x.test`;
const other = `${tag}-other@x.test`;
const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};
const files = {
  terms: csv('academic_year,name,start_date,end_date,is_current', `2026-27,${TERM},2026-08-03,2027-01-16,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY'),
  faculty: csv('email,name,department', `${mine},Me Faculty,CSE`, `${other},Other Faculty,CSE`),
  students: csv('usn,name,term,section', `1XX26CS001,Asha Secretname,${TERM},CSE-3-A`, `1XX26CS002,Ravi Hiddenname,${TERM},CSE-3-A`, `1XX26CS003,Other Student,${TERM},CSE-3-B`),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${mine},CSE 3A`, `${TERM},S1,${other},CSE 3B`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room', `${TERM},S1,${mine},CSE 3A,Mon,09:00,10:00,R1`, `${TERM},S1,${other},CSE 3B,Mon,09:00,10:00,R2`),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let me: string[];
let them: string[];
let institutionId: string;
let myAlloc: string;
let theirAlloc: string;
const api = () => request(server);
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/** Polls a job until it leaves QUEUED/RUNNING. */
async function finished(id: string) {
  for (let i = 0; i < 50; i++) {
    const res = await api().get(`/api/v1/ai/jobs/${id}`).set('Cookie', me);
    if (!['QUEUED', 'RUNNING'].includes(res.body.data.status)) return res.body.data;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job did not finish');
}

beforeAll(async () => {
  institutionId = (await prisma.institution.create({ data: { name: 'AI Studio E2E', code: INST } })).id;
  const report = await importAcademicData(INST, files, { commit: true });
  expect(report.errors).toEqual([]);
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await prisma.account.updateMany({ where: { user: { email: { in: [mine, other] } } }, data: { password: hash } });
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
  me = (await api().post('/api/v1/auth/sign-in/email').send({ email: mine, password: PASSWORD })).headers['set-cookie'] as unknown as string[];
  them = (await api().post('/api/v1/auth/sign-in/email').send({ email: other, password: PASSWORD })).headers['set-cookie'] as unknown as string[];
  myAlloc = (await api().get('/api/v1/faculty/me/academic-context').set('Cookie', me)).body.data.allocations[0].id;
  theirAlloc = (await api().get('/api/v1/faculty/me/academic-context').set('Cookie', them)).body.data.allocations[0].id;

  // One confirmed class: 002 absent on Monday 28 Sep.
  const session = (await api().post('/api/v1/class-sessions').set('Cookie', me).send({ allocationId: myAlloc, date: '2026-09-28', startTime: '09:00' })).body.data.id;
  const preview = await api().post(`/api/v1/class-sessions/${session}/attendance/preview`).set('Cookie', me).send({ mode: 'ABSENT', text: '002' });
  expect((await api().post(`/api/v1/class-sessions/${session}/attendance/confirm`).set('Cookie', me).send({ previewId: preview.body.data.previewId, idempotencyKey: `${tag}-c`, confirmation: true })).status).toBe(201);
});

afterAll(async () => {
  stub.close();
  const where = { institutionId };
  await prisma.aiJob.deleteMany({ where });
  await prisma.attendanceRecordVersion.deleteMany({ where: { record: where } });
  await prisma.attendanceRecord.deleteMany({ where });
  await prisma.attendanceSubmission.deleteMany({ where });
  await prisma.auditLog.deleteMany({ where });
  await prisma.outboxEvent.deleteMany({ where });
  await prisma.classSession.deleteMany({ where });
  await prisma.subjectAllocation.deleteMany({ where });
  await prisma.teachingGroup.deleteMany({ where });
  await prisma.studentEnrollment.deleteMany({ where: { student: where } });
  await prisma.student.deleteMany({ where });
  await prisma.section.deleteMany({ where });
  await prisma.academicTerm.deleteMany({ where });
  await prisma.subject.deleteMany({ where });
  await prisma.user.deleteMany({ where });
  await prisma.department.deleteMany({ where });
  await prisma.institution.delete({ where: { id: institutionId } });
  await app?.close();
});

describe('AI Studio', () => {
  it('reports that AI is configured and lists the workbook templates', async () => {
    const res = await api().get('/api/v1/ai/status').set('Cookie', me);
    expect(res.body.data.aiConfigured).toBe(true);
    expect(res.body.data.templates.map((t: { id: string }) => t.id)).toEqual(['attendance-summary', 'absentees', 'low-attendance', 'consolidated']);
  });

  it('turns a plain request into a workbook spec for my own class only', async () => {
    const ok = await api().post('/api/v1/ai/excel-requests/interpret').set('Cookie', me).send({ request: 'September attendance for my S1 class' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.spec).toEqual({ template: 'attendance-summary', allocationId: myAlloc, from: '2026-09-01', to: '2026-09-30' });
    expect((await api().post('/api/v1/ai/excel-requests/interpret').set('Cookie', me).send({ request: 'attendance for class 99' })).status).toBe(422);
    const none = await api().post('/api/v1/ai/excel-requests/interpret').set('Cookie', me).send({ request: 'what is the weather' });
    expect(none.status).toBe(422);
    expect(none.body.error.message).toBe('That is not about your classes.');
  });

  it('builds a workbook from real records and keeps it in my history', async () => {
    const started = await api().post('/api/v1/ai/excel-jobs').set('Cookie', me).send({ template: 'attendance-summary', allocationId: myAlloc, from: '2026-09-01', to: '2026-09-30' });
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    const job = await finished(started.body.data.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', kind: 'EXCEL', result: { rows: 2 } });
    const file = await api().get(`/api/v1/ai/jobs/${job.id}/download`).set('Cookie', me).buffer(true).parse(binary);
    expect(file.headers['content-type']).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body);
    const rows = wb.worksheets[0]!.getSheetValues().filter(Boolean).map((r) => (r as unknown[]).slice(1));
    expect(rows).toContainEqual(['1XX26CS002', 'Ravi Hiddenname', 0, 1, 0, 'Yes']);
    expect(rows).toContainEqual(['1XX26CS001', 'Asha Secretname', 1, 1, 100, '']);
    expect((await api().get('/api/v1/ai/jobs').set('Cookie', me)).body.data.map((j: { id: string }) => j.id)).toContain(job.id);
  });

  it('rejects other faculty classes, missing filters and other faculty jobs', async () => {
    expect((await api().post('/api/v1/ai/excel-jobs').set('Cookie', me).send({ template: 'attendance-summary', allocationId: theirAlloc })).status).toBe(404);
    expect((await api().post('/api/v1/ai/excel-jobs').set('Cookie', me).send({ template: 'consolidated' })).status).toBe(400);
    expect((await api().post('/api/v1/ai/excel-jobs').set('Cookie', me).send({ template: 'absentees', from: '2026-09-30', to: '2026-09-01' })).status).toBe(400);
    const mineJob = (await api().get('/api/v1/ai/jobs').set('Cookie', me)).body.data[0].id;
    expect((await api().get(`/api/v1/ai/jobs/${mineJob}`).set('Cookie', them)).status).toBe(404);
    expect((await api().get(`/api/v1/ai/jobs/${mineJob}/download`).set('Cookie', them)).status).toBe(404);
  });

  it('lists absentees across my classes over a date range', async () => {
    const job = await finished((await api().post('/api/v1/ai/excel-jobs').set('Cookie', me).send({ template: 'absentees', from: '2026-09-01', to: '2026-09-30' })).body.data.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', result: { rows: 1 } });
  });

  it('drafts an outline for review, then builds the slides the teacher approved', async () => {
    const outline = await api().post('/api/v1/ai/presentation-outlines').set('Cookie', me).send({ topic: 'Stacks', slideCount: 3 });
    expect(outline.status, JSON.stringify(outline.body)).toBe(200);
    expect(outline.body.data).toMatchObject({ title: 'Stacks', references: [] });
    const edited = { ...outline.body.data, slides: [...outline.body.data.slides, { title: 'Added by the teacher', bullets: ['Queues next week'], notes: '' }] };
    const job = await finished((await api().post('/api/v1/ai/presentation-jobs').set('Cookie', me).send(edited)).body.data.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', kind: 'PRESENTATION', result: { slides: 3 } });
    const file = await api().get(`/api/v1/ai/jobs/${job.id}/download`).set('Cookie', me).buffer(true).parse(binary);
    expect(file.headers['content-type']).toContain('presentationml');
    expect(file.body.subarray(0, 2).toString()).toBe('PK');
  });

  it('finds papers, labels preprints and only accepts citations to them', async () => {
    const ok = await finished((await api().post('/api/v1/ai/research-jobs').set('Cookie', me).send({ question: 'graph neural networks' })).body.data.id);
    expect(ok.status).toBe('SUCCEEDED');
    expect(ok.result.papers.map((p: { peerReviewed: boolean }) => p.peerReviewed)).toEqual([true, false]);
    expect(ok.result.summary.overview).toBe('Graphs help [1].');
    expect(ok.result.basis).toContain('abstracts only');

    researchCites = [1, 7];
    const bad = await finished((await api().post('/api/v1/ai/research-jobs').set('Cookie', me).send({ question: 'graph neural networks' })).body.data.id);
    expect(bad).toMatchObject({ status: 'FAILED', error: expect.stringContaining('not in the search results') });

    // Research → slides: references come from the verified papers, not the model.
    const outline = await api().post('/api/v1/ai/presentation-outlines').set('Cookie', me).send({ topic: 'Graph learning', researchJobId: ok.id });
    expect(outline.body.data.references[0]).toContain('Graph learning survey');
  });

  it('never sends student names or USNs to the AI', () => {
    expect(prompts.length).toBeGreaterThan(0);
    for (const p of prompts) for (const leak of ['Secretname', 'Hiddenname', '1XX26CS00']) expect(p).not.toContain(leak);
  });
});
