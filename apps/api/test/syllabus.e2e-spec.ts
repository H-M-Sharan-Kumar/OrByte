import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `syl${Date.now()}`;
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
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY', 'S2,Theory Two,CSE,THEORY'),
  syllabus: csv(
    'subject,unit,unit_title,topic,hours',
    'S1,1,Basics,Topic A,1', 'S1,1,Basics,Topic B,2', 'S1,2,Advanced,Topic C,1',
    'S2,1,Other,Foreign topic,1',
  ),
  faculty: csv('email,name,department', `${mine},Me,CSE`, `${other},Other,CSE`),
  students: csv('usn,name,term,section', `1XX26CS001,Student 1,${TERM},CSE-3-A`),
  groups: csv('term,kind,name,section,usn'),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${mine},CSE 3A`, `${TERM},S2,${other},CSE 3A`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room', `${TERM},S1,${mine},CSE 3A,Mon,09:00,10:00,R1`),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let me: string[];
let them: string[];
let allocationId: string;
let topic: Record<string, string>; // title -> id

const api = () => request(server);
async function signIn(email: string) {
  const res = await api().post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as string[];
}
async function openSession(date: string) {
  const res = await api().post('/api/v1/class-sessions').set('Cookie', me).send({ allocationId, date, startTime: '09:00' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}
const setTopics = (sessionId: string, topics: object[], cookie = me) => api().patch(`/api/v1/class-sessions/${sessionId}/topics`).set('Cookie', cookie).send({ topics });

beforeAll(async () => {
  await prisma.institution.create({ data: { name: 'Syllabus E2E', code: INST } });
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
  topic = Object.fromEntries((await prisma.syllabusTopic.findMany({ where: { unit: { syllabus: { subject: { institution: { code: INST } } } } } })).map((t) => [t.title, t.id]));
});

afterAll(async () => {
  const inst = await prisma.institution.findUnique({ where: { code: INST } });
  if (inst) {
    const where = { institutionId: inst.id };
    await prisma.sessionTopic.deleteMany({ where: { classSession: where } });
    await prisma.auditLog.deleteMany({ where });
    await prisma.classSession.deleteMany({ where });
    await prisma.syllabus.deleteMany({ where }); // cascades units and topics
    await prisma.timetableEntry.deleteMany({ where: { allocation: where } });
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

describe('syllabus', () => {
  it('lists only syllabi of subjects I teach, with hours', async () => {
    const res = await api().get('/api/v1/syllabus').set('Cookie', me);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ subject: { code: 'S1' }, units: 2, topics: 3, hours: 4 });
    const foreign = await prisma.syllabus.findFirstOrThrow({ where: { subject: { code: 'S2', institution: { code: INST } } } });
    expect((await api().get(`/api/v1/syllabus/${foreign.id}`).set('Cookie', me)).status).toBe(404);
  });

  it('re-importing keeps topic ids (links to sessions survive)', async () => {
    const again = await importAcademicData(INST, { syllabus: files.syllabus }, { commit: true });
    expect(again.counts.syllabus).toEqual({ created: 0, updated: 4 });
    const ids = await prisma.syllabusTopic.findMany({ where: { id: { in: Object.values(topic) } } });
    expect(ids).toHaveLength(4);
  });
});

describe('topics taught', () => {
  it('records topics for my past class, replacing the previous set, with an audit entry', async () => {
    const sessionId = await openSession('2026-09-28');
    expect((await setTopics(sessionId, [{ topicId: topic['Topic A'], coverage: 'PARTIAL' }])).status).toBe(200);
    const res = await setTopics(sessionId, [{ topicId: topic['Topic A'], coverage: 'COMPLETED' }, { topicId: topic['Topic B'], coverage: 'PARTIAL' }]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.taught).toHaveLength(2);
    expect(await prisma.auditLog.count({ where: { action: 'session_topics.updated', entityId: sessionId } })).toBe(2);
  });

  it('rejects other subjects, duplicates, cancelled classes and other faculty', async () => {
    const past = await openSession('2026-10-05');
    expect((await setTopics(past, [{ topicId: topic['Foreign topic'], coverage: 'COMPLETED' }])).status).toBe(400);
    expect((await setTopics(past, [{ topicId: topic['Topic C'], coverage: 'COMPLETED' }, { topicId: topic['Topic C'], coverage: 'PARTIAL' }])).status).toBe(400);
    expect((await setTopics(past, [{ topicId: topic['Topic C'], coverage: 'COMPLETED' }], them)).status).toBe(404);
    // Future classes cannot be opened at all (academic module), so they never reach topic recording.
    expect((await api().patch(`/api/v1/class-sessions/${past}/status`).set('Cookie', me).send({ status: 'CANCELLED' })).status).toBe(200);
    expect((await setTopics(past, [{ topicId: topic['Topic C'], coverage: 'COMPLETED' }])).status).toBe(409);
  });
});

describe('teaching plan and progress', () => {
  it('weights progress by hours and explains it', async () => {
    const res = await api().get(`/api/v1/teaching-plans/${allocationId}`).set('Cookie', me);
    expect(res.status).toBe(200);
    const p = res.body.data;
    // Topic A (1h) completed of 4h total; B partly done does not count yet.
    expect(p.summary).toMatchObject({ totalHours: 4, completedHours: 1, completedPercent: 25 });
    const [a, b, c] = p.units.flatMap((u: { topics: object[] }) => u.topics);
    expect(a).toMatchObject({ coverage: 'COMPLETED', lastTaught: '2026-09-28', forecastDate: null });
    expect(b).toMatchObject({ coverage: 'PARTIAL' });
    expect(c).toMatchObject({ coverage: null });
    // Weekly 1-hour Monday classes from 3 Aug: topics A, B, C finish on the 1st, 3rd and 4th Mondays.
    expect([a.plannedDate, b.plannedDate, c.plannedDate]).toEqual(['2026-08-03', '2026-08-17', '2026-08-24']);
    expect(p.explanation).toContain('1 of 4 syllabus hours completed (25%)');

    const all = await api().get('/api/v1/syllabus/progress').set('Cookie', me);
    expect(all.body.data).toHaveLength(1);
    expect((await api().get(`/api/v1/teaching-plans/${allocationId}`).set('Cookie', them)).status).toBe(404);
  });
});

describe('reports', () => {
  it('lists the catalog and downloads the syllabus progress workbook for my class only', async () => {
    const cat = await api().get('/api/v1/reports/catalog').set('Cookie', me);
    expect(cat.body.data.map((r: { id: string }) => r.id)).toEqual(['attendance-register', 'marks', 'syllabus-progress']);
    const file = await api().get(`/api/v1/reports/syllabus-progress/export?allocationId=${allocationId}`).set('Cookie', me).buffer();
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');
    expect(file.headers['content-disposition']).toContain('syllabus-S1-CSE_3A.xlsx');
    expect((await api().get(`/api/v1/reports/syllabus-progress/export?allocationId=${allocationId}`).set('Cookie', them)).status).toBe(404);
  });
});
