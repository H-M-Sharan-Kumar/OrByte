import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

// Phase 8 tenant-isolation suite (D12): two institutions with identical codes; nothing of one is reachable from the other.
vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `ten${Date.now()}`;
const PASSWORD = 'correct-horse-battery';
const TERM = 'T1';
const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};
// Same subject codes, section names and USNs in both institutions on purpose.
const filesFor = (email: string) => ({
  terms: csv('academic_year,name,start_date,end_date,is_current', `2026-27,${TERM},2026-08-03,2027-01-16,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY'),
  syllabus: csv('subject,unit,unit_title,topic,hours', 'S1,1,Basics,Intro,2'),
  faculty: csv('email,name,department', `${email},Faculty,CSE`),
  students: csv('usn,name,term,section', `1XX26CS001,Student One,${TERM},CSE-3-A`, `1XX26CS002,Student Two,${TERM},CSE-3-A`),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${email},CSE 3A`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room', `${TERM},S1,${email},CSE 3A,Mon,09:00,10:00,R1`),
});
const emailA = `${tag}-a@x.test`;
const emailB = `${tag}-b@x.test`;

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
const institutions: string[] = [];
let a: string[];
let b: string[];
const ids: Record<string, string> = {};
const api = () => request(server);

beforeAll(async () => {
  for (const [code, email] of [[`${tag}-A`, emailA], [`${tag}-B`, emailB]] as const) {
    institutions.push((await prisma.institution.create({ data: { name: code, code } })).id);
    const report = await importAcademicData(code, filesFor(email), { commit: true });
    expect(report.errors).toEqual([]);
  }
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await prisma.account.updateMany({ where: { user: { email: { in: [emailA, emailB] } } }, data: { password: hash } });
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
  const signIn = async (email: string) => (await api().post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD })).headers['set-cookie'] as unknown as string[];
  a = await signIn(emailA);
  b = await signIn(emailB);

  // Institution A: a class with confirmed attendance, topics, an assessment with marks and an AI job.
  ids.allocation = (await api().get('/api/v1/faculty/me/academic-context').set('Cookie', a)).body.data.allocations[0].id;
  ids.session = (await api().post('/api/v1/class-sessions').set('Cookie', a).send({ allocationId: ids.allocation, date: '2026-09-28', startTime: '09:00' })).body.data.id;
  const preview = await api().post(`/api/v1/class-sessions/${ids.session}/attendance/preview`).set('Cookie', a).send({ mode: 'ABSENT', text: '002' });
  expect((await api().post(`/api/v1/class-sessions/${ids.session}/attendance/confirm`).set('Cookie', a).send({ previewId: preview.body.data.previewId, idempotencyKey: `${tag}-c`, confirmation: true })).status).toBe(201);
  ids.record = (await api().get(`/api/v1/class-sessions/${ids.session}/attendance`).set('Cookie', a)).body.data.records.find((r: { status: string }) => r.status === 'ABSENT').id;
  ids.student = (await api().get('/api/v1/students').set('Cookie', a)).body.data[0].id;
  ids.assessment = (await api().post('/api/v1/assessments').set('Cookie', a).send({ allocationId: ids.allocation, name: 'IA 1', type: 'INTERNAL', maxMarks: 20 })).body.data.id;
  ids.job = (await api().post('/api/v1/ai/excel-jobs').set('Cookie', a).send({ template: 'attendance-summary', allocationId: ids.allocation })).body.data.id;
  ids.topic = (await api().get(`/api/v1/class-sessions/${ids.session}/topics`).set('Cookie', a)).body.data.units[0].topics[0].id;
  expect(Object.values(ids).every(Boolean), JSON.stringify(ids)).toBe(true);
});

afterAll(async () => {
  const where = { institutionId: { in: institutions } };
  await prisma.aiJob.deleteMany({ where });
  await prisma.sessionTopic.deleteMany({ where: { classSession: where } });
  await prisma.assessment.deleteMany({ where });
  await prisma.attendanceRecordVersion.deleteMany({ where: { record: where } });
  await prisma.attendanceRecord.deleteMany({ where });
  await prisma.attendanceSubmission.deleteMany({ where });
  await prisma.auditLog.deleteMany({ where });
  await prisma.outboxEvent.deleteMany({ where });
  await prisma.classSession.deleteMany({ where });
  await prisma.syllabusTopic.deleteMany({ where: { unit: { syllabus: where } } });
  await prisma.syllabusUnit.deleteMany({ where: { syllabus: where } });
  await prisma.syllabus.deleteMany({ where });
  await prisma.subjectAllocation.deleteMany({ where });
  await prisma.teachingGroup.deleteMany({ where });
  await prisma.studentEnrollment.deleteMany({ where: { student: where } });
  await prisma.student.deleteMany({ where });
  await prisma.section.deleteMany({ where });
  await prisma.academicTerm.deleteMany({ where });
  await prisma.subject.deleteMany({ where });
  await prisma.user.deleteMany({ where });
  await prisma.department.deleteMany({ where });
  await prisma.institution.deleteMany({ where: { id: { in: institutions } } });
  await app?.close();
});

describe('tenant isolation', () => {
  it("returns 404 for every one of institution A's records when read by institution B", async () => {
    const reads = [
      `/class-sessions/${ids.session}`,
      `/class-sessions/${ids.session}/roster`,
      `/class-sessions/${ids.session}/attendance`,
      `/class-sessions/${ids.session}/topics`,
      `/attendance/register?allocationId=${ids.allocation}`,
      `/attendance/register/export?allocationId=${ids.allocation}`,
      `/students/${ids.student}`,
      `/assessments/${ids.assessment}`,
      `/assessments/${ids.assessment}/marks`,
      `/reports/marks/export?assessmentId=${ids.assessment}`,
      `/teaching-plans/${ids.allocation}`,
      `/reports/syllabus-progress/export?allocationId=${ids.allocation}`,
      `/ai/jobs/${ids.job}`,
      `/ai/jobs/${ids.job}/download`,
    ];
    for (const path of reads) {
      expect((await api().get(`/api/v1${path}`).set('Cookie', a)).status, `A ${path}`).toBe(200);
      expect((await api().get(`/api/v1${path}`).set('Cookie', b)).status, `B ${path}`).toBe(404);
    }
  });

  it("refuses institution B's writes to institution A's records", async () => {
    const writes: [string, string, object][] = [
      ['post', `/class-sessions/${ids.session}/attendance/preview`, { mode: 'ABSENT', text: '001' }],
      ['patch', `/attendance/${ids.record}`, { status: 'PRESENT', reason: 'Trying from elsewhere' }],
      ['patch', `/class-sessions/${ids.session}/topics`, { topics: [{ topicId: ids.topic, coverage: 'COMPLETED' }] }],
      ['post', '/class-sessions', { allocationId: ids.allocation, date: '2026-09-21', startTime: '09:00' }],
      ['post', '/assessments', { allocationId: ids.allocation, name: 'Hijack', type: 'QUIZ', maxMarks: 10 }],
      ['post', '/ai/excel-jobs', { template: 'attendance-summary', allocationId: ids.allocation }],
    ];
    for (const [method, path, body] of writes) {
      const res = await (api() as unknown as Record<string, (p: string) => request.Test>)[method]!(`/api/v1${path}`).set('Cookie', b).send(body);
      expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBe(404);
    }
    // Nothing changed in A.
    const att = await api().get(`/api/v1/class-sessions/${ids.session}/attendance`).set('Cookie', a);
    expect(att.body.data.records.find((r: { id: string }) => r.id === ids.record).status).toBe('ABSENT');
    expect(await prisma.assessment.count({ where: { name: 'Hijack' } })).toBe(0);
  });

  it("keeps each institution's lists to itself even with identical codes and USNs", async () => {
    const studentsB = (await api().get('/api/v1/students').set('Cookie', b)).body.data as { id: string }[];
    expect(studentsB).toHaveLength(2);
    expect(studentsB.map((s) => s.id)).not.toContain(ids.student);
    expect((await api().get('/api/v1/assessments').set('Cookie', b)).body.data).toEqual([]);
    expect((await api().get('/api/v1/ai/jobs').set('Cookie', b)).body.data).toEqual([]);
    const ctxB = (await api().get('/api/v1/faculty/me/academic-context').set('Cookie', b)).body.data;
    expect(ctxB.allocations.map((x: { id: string }) => x.id)).not.toContain(ids.allocation);
  });
});
