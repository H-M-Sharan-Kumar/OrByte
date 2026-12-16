import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `att${Date.now()}`;
const INST = `${tag}-I`;
const PASSWORD = 'correct-horse-battery';
const TERM = 'T1';
const mine = `${tag}-me@x.test`;
const other = `${tag}-other@x.test`;

const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};

// Section A: 1XX26CS001-004 plus lateral 2XX25CS003 (same suffix 003 as 1XX26CS003). Section B: 1XX26CS005-006.
const files = {
  terms: csv('academic_year,name,start_date,end_date,is_current', `2026-27,${TERM},2026-08-03,2027-01-16,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY', 'L1,Lab One,CSE,LAB'),
  faculty: csv('email,name,department', `${mine},Me,CSE`, `${other},Other,CSE`),
  students: csv('usn,name,term,section',
    ...[1, 2, 3, 4, 5, 6].map((i) => `1XX26CS00${i},Student ${i},${TERM},CSE-3-${i <= 4 ? 'A' : 'B'}`),
    `2XX25CS003,Lateral Three,${TERM},CSE-3-A`),
  groups: csv('term,kind,name,section,usn', `${TERM},BATCH,CSE 3A - B1,CSE-3-A,1XX26CS001`, `${TERM},BATCH,CSE 3A - B1,CSE-3-A,1XX26CS002`),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${mine},CSE 3A`, `${TERM},L1,${mine},CSE 3A - B1`, `${TERM},S1,${other},CSE 3B`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room',
    `${TERM},S1,${mine},CSE 3A,Mon,09:00,10:00,R1`, `${TERM},L1,${mine},CSE 3A - B1,Tue,14:00,16:00,Lab`, `${TERM},S1,${other},CSE 3B,Mon,09:00,10:00,R2`),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let me: string[];
let them: string[];
let alloc: Record<string, string>;

async function signIn(email: string) {
  const res = await request(server).post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as string[];
}

const api = () => request(server);
async function openSession(allocationId: string, date: string, startTime: string, cookie = me) {
  const res = await api().post('/api/v1/class-sessions').set('Cookie', cookie).send({ allocationId, date, startTime });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}
const preview = (sessionId: string, body: object, cookie = me) => api().post(`/api/v1/class-sessions/${sessionId}/attendance/preview`).set('Cookie', cookie).send(body);
const confirm = (sessionId: string, previewId: string, idempotencyKey: string, cookie = me) =>
  api().post(`/api/v1/class-sessions/${sessionId}/attendance/confirm`).set('Cookie', cookie).send({ previewId, idempotencyKey, confirmation: true });

beforeAll(async () => {
  await prisma.institution.create({ data: { name: 'Attendance E2E', code: INST } });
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
  alloc = Object.fromEntries(ctx.body.data.allocations.map((a: { id: string; group: { name: string } }) => [a.group.name, a.id]));
});

afterAll(async () => {
  const inst = await prisma.institution.findUnique({ where: { code: INST } });
  if (inst) {
    const where = { institutionId: inst.id };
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
    await prisma.institution.delete({ where: { id: inst.id } });
  }
  await app?.close();
  await prisma.$disconnect();
});

describe('preview', () => {
  it('ABSENT list: listed absent, rest of the roster present, full USNs resolved', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-08-03', '09:00');
    const res = await preview(sid, { text: 'ABSENT: 001, 004' });
    expect(res.status).toBe(201);
    const d = res.body.data;
    expect(d.matched.map((m: { fullUsn: string }) => m.fullUsn)).toEqual(['1XX26CS001', '1XX26CS004']);
    expect(d.summary).toEqual({ total: 5, present: 3, absent: 2 });
    expect(d.previewId).toBeTruthy();
  });

  it('PRESENT list: listed present, rest absent', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-08-10', '09:00');
    const d = (await preview(sid, { text: 'PRESENT: 001' })).body.data;
    expect(d.summary).toEqual({ total: 5, present: 1, absent: 4 });
  });

  it('reports unknown, other-section, duplicate and ambiguous entries and saves nothing', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-08-17', '09:00');
    const d = (await preview(sid, { text: 'ABSENT: 999, 005, 001 001, 003' })).body.data;
    expect(d.unmatchedSuffixes).toEqual(['999', '005']); // 005 is in section B
    expect(d.duplicateSuffixes).toEqual(['001']);
    expect(d.ambiguousSuffixes).toEqual(['003']);
    expect(d.previewId).toBeNull();
    expect(await prisma.attendanceSubmission.count({ where: { classSessionId: sid } })).toBe(0);
  });

  it('accepts a full USN to resolve an ambiguous suffix', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-08-24', '09:00');
    const d = (await preview(sid, { text: 'ABSENT: 2XX25CS003' })).body.data;
    expect(d.ambiguousSuffixes).toEqual([]);
    expect(d.matched[0].fullUsn).toBe('2XX25CS003');
  });

  it('rejects empty input and a mode that contradicts the text', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-08-31', '09:00');
    expect((await preview(sid, { text: 'ABSENT:' })).body.data.errors).toHaveLength(1);
    expect((await preview(sid, { mode: 'ABSENT', text: 'PRESENT: 001' })).body.data.errors).toHaveLength(1);
  });

  it('a grid (MANUAL) preview must cover the whole roster exactly once', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-08-31', '09:00');
    const roster = (await api().get(`/api/v1/class-sessions/${sid}/roster`).set('Cookie', me)).body.data.students;
    const bad = await preview(sid, { statuses: [{ studentId: roster[0].id, status: 'ABSENT' }] });
    expect(bad.status).toBe(400);
    const ok = await preview(sid, { statuses: roster.map((s: { id: string }, i: number) => ({ studentId: s.id, status: i === 0 ? 'ABSENT' : 'PRESENT' })) });
    expect(ok.body.data).toMatchObject({ mode: 'MANUAL', summary: { absent: 1 } });
  });

  it('rejects another faculty\'s session and a wrong-session confirm', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-09-07', '09:00');
    expect((await preview(sid, { text: 'ABSENT: 001' }, them)).status).toBe(404);
    const p = (await preview(sid, { text: 'ABSENT: 001' })).body.data.previewId;
    const otherSid = await openSession(alloc['CSE 3A'], '2026-09-14', '09:00');
    expect((await confirm(otherSid, p, `${tag}-wrong-session`)).status).toBe(404);
  });
});

describe('confirm', () => {
  it('requires explicit confirmation', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-09-21', '09:00');
    const p = (await preview(sid, { text: 'ABSENT: none' })).body.data.previewId;
    const res = await api().post(`/api/v1/class-sessions/${sid}/attendance/confirm`).set('Cookie', me).send({ previewId: p, idempotencyKey: `${tag}-noconfirm`, confirmation: false });
    expect(res.status).toBe(400);
    expect(await prisma.attendanceRecord.count({ where: { classSessionId: sid } })).toBe(0);
  });

  it('commits only the latest revision; retries are idempotent; a second submission is refused', async () => {
    const sid = await openSession(alloc['CSE 3A'], '2026-09-28', '09:00');
    const first = (await preview(sid, { text: 'ABSENT: 001' })).body.data;
    const second = (await preview(sid, { text: 'ABSENT: 002, 004' })).body.data; // the faculty edited the list
    expect(second.revision).toBe(first.revision + 1);
    expect((await confirm(sid, first.previewId, `${tag}-stale`)).status).toBe(409);

    const key = `${tag}-commit`;
    const ok = await confirm(sid, second.previewId, key);
    expect(ok.status).toBe(201);
    expect(ok.body.data.summary).toEqual({ total: 5, present: 3, absent: 2 });
    expect(ok.body.data.records.filter((r: { status: string }) => r.status === 'ABSENT').map((r: { usn: string }) => r.usn)).toEqual(['1XX26CS002', '1XX26CS004']);

    const retry = await confirm(sid, second.previewId, key);
    expect(retry.status).toBe(201);
    expect(await prisma.attendanceRecord.count({ where: { classSessionId: sid } })).toBe(5);

    expect((await preview(sid, { text: 'ABSENT: 001' })).status).toBe(409);
    expect((await api().patch(`/api/v1/class-sessions/${sid}/status`).set('Cookie', me).send({ status: 'CANCELLED' })).status).toBe(409);

    const day = (await api().get('/api/v1/timetable?from=2026-09-28&to=2026-09-28').set('Cookie', me)).body.data;
    expect(day.find((c: { sessionId: string }) => c.sessionId === sid).attendanceTaken).toBe(true);

    // audit + outbox are written with the submission
    expect(await prisma.auditLog.count({ where: { entityId: sid, action: 'attendance.submitted' } })).toBe(1);
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { type: 'attendance.submitted', payload: { path: ['classSessionId'], equals: sid } } });
    expect((event.payload as { absentStudentIds: string[] }).absentStudentIds).toHaveLength(2);
  });

  it('refuses to commit when the roster changed after the preview', async () => {
    const sid = await openSession(alloc['CSE 3A - B1'], '2026-08-04', '14:00');
    const p = (await preview(sid, { text: 'ABSENT: none' })).body.data;
    expect(p.summary.total).toBe(2);
    const s3 = await prisma.student.findFirstOrThrow({ where: { usn: '1XX26CS003', institution: { code: INST } } });
    const group = await prisma.teachingGroup.findFirstOrThrow({ where: { name: 'CSE 3A - B1', term: { institution: { code: INST } } } });
    await prisma.teachingGroupMember.create({ data: { groupId: group.id, studentId: s3.id } });
    expect((await confirm(sid, p.previewId, `${tag}-roster`)).status).toBe(409);
  });
});

describe('corrections (D2)', () => {
  let sid: string;
  let recordId: string;

  beforeAll(async () => {
    sid = await openSession(alloc['CSE 3A'], '2026-10-05', '09:00');
    const p = (await preview(sid, { text: 'ABSENT: 001' })).body.data.previewId;
    const res = await confirm(sid, p, `${tag}-corr`);
    recordId = res.body.data.records.find((r: { usn: string }) => r.usn === '1XX26CS001').id;
  });

  it('needs a reason and keeps the prior value, actor and reason', async () => {
    expect((await api().patch(`/api/v1/attendance/${recordId}`).set('Cookie', me).send({ status: 'PRESENT' })).status).toBe(400);
    const res = await api().patch(`/api/v1/attendance/${recordId}`).set('Cookie', me).send({ status: 'PRESENT', reason: 'Arrived late with a medical note' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'PRESENT', version: 2, history: [{ version: 1, previousStatus: 'ABSENT', newStatus: 'PRESENT', reason: 'Arrived late with a medical note' }] });
    const v = await prisma.attendanceRecordVersion.findFirstOrThrow({ where: { recordId } });
    const myProfile = await prisma.facultyProfile.findFirstOrThrow({ where: { user: { email: mine } } });
    expect(v.changedByFacultyId).toBe(myProfile.id);
    expect(await prisma.auditLog.count({ where: { entityId: recordId, action: 'attendance.corrected' } })).toBe(1);
  });

  it('is refused for other faculty and after the correction window', async () => {
    expect((await api().patch(`/api/v1/attendance/${recordId}`).set('Cookie', them).send({ status: 'ABSENT', reason: 'not my class' })).status).toBe(404);
    await prisma.attendanceSubmission.updateMany({ where: { classSessionId: sid, status: 'SUBMITTED' }, data: { correctableUntil: new Date(Date.now() - 1000) } });
    const res = await api().patch(`/api/v1/attendance/${recordId}`).set('Cookie', me).send({ status: 'ABSENT', reason: 'changed my mind' });
    expect(res.status).toBe(409);
  });
});

describe('register, analytics, absentees and export', () => {
  it('builds the register with per-student percentages', async () => {
    const res = await api().get(`/api/v1/attendance/register?allocationId=${alloc['CSE 3A']}`).set('Cookie', me);
    expect(res.status).toBe(200);
    const s2 = res.body.data.students.find((s: { usn: string }) => s.usn === '1XX26CS002');
    expect(s2.held).toBe(res.body.data.sessions.length);
    expect(s2.statuses).toHaveLength(res.body.data.sessions.length);
    expect((await api().get(`/api/v1/attendance/register?allocationId=${alloc['CSE 3A']}`).set('Cookie', them)).status).toBe(404);

    // The student detail carries the same per-subject figures, for the caller's classes only.
    const detail = (await api().get(`/api/v1/students/${s2.id}`).set('Cookie', me)).body.data;
    expect(detail.attendance).toEqual([expect.objectContaining({ allocationId: alloc['CSE 3A'], present: s2.present, held: s2.held, percentage: s2.percentage })]);
  });

  it('flags students under the threshold', async () => {
    const res = await api().get(`/api/v1/attendance/analytics?allocationId=${alloc['CSE 3A']}`).set('Cookie', me);
    expect(res.body.data.threshold).toBe(75);
    expect(res.body.data.belowThreshold.map((s: { usn: string }) => s.usn)).toContain('1XX26CS004');
  });

  it('lists the day\'s absentees', async () => {
    const res = await api().get('/api/v1/attendance/absentees?date=2026-09-28').set('Cookie', me);
    expect(res.body.data.classes[0].absentees.map((s: { usn: string }) => s.usn)).toEqual(['1XX26CS002', '1XX26CS004']);
  });

  it('exports the register as an .xlsx download', async () => {
    const res = await api().get(`/api/v1/attendance/register/export?allocationId=${alloc['CSE 3A']}`).set('Cookie', me).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK'); // xlsx is a zip
  });
});
