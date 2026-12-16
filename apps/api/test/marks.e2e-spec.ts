import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `mrk${Date.now()}`;
const INST = `${tag}-I`;
const PASSWORD = 'correct-horse-battery';
const TERM = 'T1';
const mine = `${tag}-me@x.test`;
const other = `${tag}-other@x.test`;

const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};

// CSE 3A: 1XX26CS001-004 plus lateral 2XX25CS003 (suffix 003 is ambiguous). CSE 3B: 1XX26CS005.
const files = {
  terms: csv('academic_year,name,start_date,end_date,is_current', `2026-27,${TERM},2026-08-03,2027-01-16,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY'),
  faculty: csv('email,name,department', `${mine},Me,CSE`, `${other},Other,CSE`),
  students: csv('usn,name,term,section', ...[1, 2, 3, 4, 5].map((i) => `1XX26CS00${i},Student ${i},${TERM},CSE-3-${i <= 4 ? 'A' : 'B'}`), `2XX25CS003,Lateral Three,${TERM},CSE-3-A`),
  groups: csv('term,kind,name,section,usn'),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${mine},CSE 3A`, `${TERM},S1,${other},CSE 3B`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room'),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let me: string[];
let them: string[];
let allocationId: string;
let assessmentId: string;
let ids: Record<string, string>; // USN -> student id

const api = () => request(server);
async function signIn(email: string) {
  const res = await api().post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as string[];
}
const grid = (cookie = me) => api().get(`/api/v1/assessments/${assessmentId}/marks`).set('Cookie', cookie);
const draft = (revision: number, entries: object[]) => api().put(`/api/v1/assessments/${assessmentId}/marks/draft`).set('Cookie', me).send({ revision, entries });

beforeAll(async () => {
  const inst = await prisma.institution.create({ data: { name: 'Marks E2E', code: INST } });
  const report = await importAcademicData(INST, files, { commit: true });
  expect(report.errors).toEqual([]);
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await prisma.account.updateMany({ where: { user: { email: { in: [mine, other] } } }, data: { password: hash } });
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
  me = await signIn(mine);
  them = await signIn(other);
  const ctx = await api().get('/api/v1/faculty/me/academic-context').set('Cookie', me);
  allocationId = ctx.body.data.allocations[0].id;
  ids = Object.fromEntries((await prisma.student.findMany({ where: { institutionId: inst.id } })).map((s) => [s.usn, s.id]));
});

afterAll(async () => {
  const inst = await prisma.institution.findUnique({ where: { code: INST } });
  if (inst) {
    const where = { institutionId: inst.id };
    await prisma.assessment.deleteMany({ where }); // cascades marks and versions
    await prisma.auditLog.deleteMany({ where });
    await prisma.outboxEvent.deleteMany({ where });
    await prisma.subjectAllocation.deleteMany({ where });
    await prisma.teachingGroup.deleteMany({ where });
    await prisma.studentEnrollment.deleteMany({ where: { student: where } });
    await prisma.student.deleteMany({ where });
    await prisma.section.deleteMany({ where });
    await prisma.academicTerm.deleteMany({ where });
    await prisma.subject.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.department.deleteMany({ where });
    await prisma.institution.delete({ where: { id: inst.id } });
  }
  await app?.close();
});

describe('assessments', () => {
  it('creates an assessment for my own class only, with validated configuration', async () => {
    const body = { allocationId, name: 'IA 1', type: 'INTERNAL', maxMarks: 20, passMarks: 8, decimalPlaces: 1 };
    expect((await api().post('/api/v1/assessments').set('Cookie', me).send({ ...body, passMarks: 25 })).status).toBe(400);
    expect((await api().post('/api/v1/assessments').set('Cookie', them).send(body)).status).toBe(404);
    const res = await api().post('/api/v1/assessments').set('Cookie', me).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    assessmentId = res.body.data.id;
    expect(res.body.data).toMatchObject({ maxMarks: 20, passMarks: 8, status: 'DRAFT', revision: 0 });
    expect((await api().post('/api/v1/assessments').set('Cookie', me).send(body)).status).toBe(409);
    expect((await api().get(`/api/v1/assessments?allocationId=${allocationId}`).set('Cookie', me)).body.data).toHaveLength(1);
  });

  it('shows the roster grid to the owner and 404 to anyone else', async () => {
    const res = await grid();
    expect(res.body.data.students.map((s: { usn: string }) => s.usn)).toEqual(['1XX26CS001', '1XX26CS002', '1XX26CS003', '1XX26CS004', '2XX25CS003']);
    expect(res.body.data.students.every((s: { markId: null }) => s.markId === null)).toBe(true);
    expect((await grid(them)).status).toBe(404);
  });
});

describe('draft marks', () => {
  it('rejects values the assessment configuration does not allow', async () => {
    const s1 = ids['1XX26CS001'];
    expect((await draft(0, [{ studentId: s1, marks: 21, absent: false }])).body.error.message).toMatch(/more than the maximum of 20/);
    expect((await draft(0, [{ studentId: s1, marks: 7.25, absent: false }])).body.error.message).toMatch(/1 decimal place/);
    expect((await draft(0, [{ studentId: s1, marks: 5, absent: true }])).status).toBe(400);
    expect((await draft(0, [{ studentId: ids['1XX26CS005'], marks: 5, absent: false }])).body.error.message).toMatch(/not on this class roster/);
    expect((await draft(0, [{ studentId: s1, marks: 5, absent: false }, { studentId: s1, marks: 6, absent: false }])).status).toBe(400);
  });

  it('saves a draft and refuses a save based on an older revision', async () => {
    const res = await draft(0, [{ studentId: ids['1XX26CS001'], marks: 18.5, absent: false }, { studentId: ids['1XX26CS002'], marks: null, absent: true }]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.assessment.revision).toBe(1);
    expect(res.body.data.students[0]).toMatchObject({ usn: '1XX26CS001', marks: 18.5, absent: false, version: 1 });
    expect((await draft(0, [{ studentId: ids['1XX26CS001'], marks: 1, absent: false }])).status).toBe(409);
    expect((await grid()).body.data.students[0].marks).toBe(18.5);
  });

  it('previews pasted marks with the attendance USN rules, saving nothing', async () => {
    const text = ['004 12', '003 10', '1XX26CS003 9.5', '2XX25CS003 AB', '999 5', '1XX26CS003 4', '004', '001 x', '002 25'].join('\n');
    const res = await api().post(`/api/v1/assessments/${assessmentId}/marks/import`).set('Cookie', me).send({ text });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.rows.map((r: { usn: string; marks: number | null; absent: boolean }) => [r.usn, r.marks, r.absent])).toEqual([
      ['1XX26CS004', 12, false], ['1XX26CS003', 9.5, false], ['2XX25CS003', null, true],
    ]);
    expect(res.body.data.errors.map((e: { line: number }) => e.line)).toEqual([2, 5, 6, 7, 8, 9]);
    expect(res.body.data.errors[0].message).toMatch(/Use the full USN/);
    expect((await grid()).body.data.assessment.revision).toBe(1);
  });
});

describe('submit and correct', () => {
  let markId: string;

  it('refuses to submit until every student has a mark or is absent, then submits with audit and outbox', async () => {
    const missing = await api().post(`/api/v1/assessments/${assessmentId}/marks/submit`).set('Cookie', me).send({ revision: 1, confirmation: true });
    expect(missing.status).toBe(400);
    expect(missing.body.error.message).toMatch(/Missing 3/);

    const rest = [['1XX26CS003', 9.5], ['1XX26CS004', 12], ['2XX25CS003', 6]] as const;
    expect((await draft(1, rest.map(([u, m]) => ({ studentId: ids[u], marks: m, absent: false })))).status).toBe(200);
    expect((await api().post(`/api/v1/assessments/${assessmentId}/marks/submit`).set('Cookie', me).send({ revision: 2 })).status).toBe(400);
    expect((await api().post(`/api/v1/assessments/${assessmentId}/marks/submit`).set('Cookie', me).send({ revision: 1, confirmation: true })).status).toBe(409);
    const res = await api().post(`/api/v1/assessments/${assessmentId}/marks/submit`).set('Cookie', me).send({ revision: 2, confirmation: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.assessment).toMatchObject({ status: 'SUBMITTED', correctable: true });

    expect(await prisma.outboxEvent.count({ where: { type: 'marks.submitted', payload: { path: ['assessmentId'], equals: assessmentId } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'marks.submitted', entityId: assessmentId } })).toBe(1);
    expect((await draft(3, [{ studentId: ids['1XX26CS001'], marks: 1, absent: false }])).status).toBe(409);
    markId = res.body.data.students.find((s: { usn: string }) => s.usn === '2XX25CS003').markId;
  });

  it('computes analytics on the server from the configured pass mark', async () => {
    const res = await api().get(`/api/v1/assessments/${assessmentId}/analytics`).set('Cookie', me);
    expect(res.body.data).toMatchObject({ students: 5, entered: 5, absent: 1, average: 11.5, median: 10.75, min: 6, max: 18.5 });
    expect(res.body.data.belowPass.map((s: { usn: string }) => s.usn)).toEqual(['2XX25CS003']);
  });

  it('corrects one mark with a reason, keeps the prior value, and refuses stale or foreign corrections', async () => {
    const patch = (body: object, cookie = me) => api().patch(`/api/v1/marks/${markId}`).set('Cookie', cookie).send(body);
    expect((await patch({ marks: 8, absent: false, version: 1, reason: 'x' })).status).toBe(400);
    expect((await patch({ marks: 21, absent: false, version: 1, reason: 'Recounted the script' })).status).toBe(400);
    expect((await patch({ marks: 8, absent: false, version: 1, reason: 'Recounted the script' }, them)).status).toBe(404);
    const res = await patch({ marks: 8, absent: false, version: 1, reason: 'Recounted the script' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ marks: 8, version: 2, history: [{ version: 1, previous: { marks: 6, absent: false }, next: { marks: 8, absent: false }, reason: 'Recounted the script' }] });
    expect((await patch({ marks: 9, absent: false, version: 1, reason: 'Second recount' })).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'marks.corrected', entityId: markId } })).toBe(1);
    expect((await api().get(`/api/v1/marks/${markId}/history`).set('Cookie', them)).status).toBe(404);
  });

  it('refuses corrections once the window has closed', async () => {
    await prisma.assessment.update({ where: { id: assessmentId }, data: { correctableUntil: new Date(Date.now() - 1000) } });
    const res = await api().patch(`/api/v1/marks/${markId}`).set('Cookie', me).send({ marks: 9, absent: false, version: 2, reason: 'Late recount' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/correction window closed/);
  });
});
