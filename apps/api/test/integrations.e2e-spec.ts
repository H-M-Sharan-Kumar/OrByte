import type { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));
const TOKEN = 'test-service-token-0123456789abcdef0123';
process.env.N8N_SERVICE_TOKEN = TOKEN; // read once when config loads, so before the app is imported

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');
const { OutboxRelay, sign } = await import('../src/integrations/integrations.module.js');

const tag = `int${Date.now()}`;
const INST = `${tag}-I`;
const PASSWORD = 'correct-horse-battery';
const TERM = 'T1';
const mine = `${tag}-me@x.test`;
const other = `${tag}-other@x.test`;
const SECRET = 'test-signing-secret-0123456789abcdef0123';

const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};
const files = {
  terms: csv('academic_year,name,start_date,end_date,is_current', `2026-27,${TERM},2026-08-03,2027-01-16,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY', 'L1,Lab One,CSE,LAB'),
  faculty: csv('email,name,department', `${mine},Me Faculty,CSE`, `${other},Other Faculty,CSE`),
  students: csv('usn,name,term,section', ...[1, 2, 3, 4, 5].map((i) => `1XX26CS00${i},Student ${i},${TERM},CSE-3-${i <= 4 ? 'A' : 'B'}`)),
  groups: csv('term,kind,name,section,usn', `${TERM},BATCH,CSE 3A - B1,CSE-3-A,1XX26CS001`),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${mine},CSE 3A`, `${TERM},L1,${mine},CSE 3A - B1`, `${TERM},S1,${other},CSE 3B`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room',
    `${TERM},S1,${mine},CSE 3A,Mon,09:00,10:00,R1`, `${TERM},L1,${mine},CSE 3A - B1,Tue,14:00,16:00,Lab`, `${TERM},S1,${other},CSE 3B,Mon,09:00,10:00,R2`),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let me: string[];
let institutionId: string;
let attendanceEventId: string;
const api = () => request(server);
const internal = (path: string, token = TOKEN) => api().get(`/api/v1/internal${path}`).set('Authorization', `Bearer ${token}`);

// A stand-in for the n8n webhook: records every request and answers with a chosen status per event.
let n8n: Server;
let n8nUrl: string;
const received: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
const statusFor = new Map<string, number>();

beforeAll(async () => {
  n8n = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.writeHead(statusFor.get(JSON.parse(body).eventId) ?? 200).end();
    });
  });
  await new Promise<void>((r) => n8n.listen(0, '127.0.0.1', r));
  n8nUrl = `http://127.0.0.1:${(n8n.address() as AddressInfo).port}/webhook/orbyte-events`;

  institutionId = (await prisma.institution.create({ data: { name: 'Integrations E2E', code: INST } })).id;
  const report = await importAcademicData(INST, files, { commit: true });
  expect(report.errors).toEqual([]);
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await prisma.account.updateMany({ where: { user: { email: { in: [mine, other] } } }, data: { password: hash } });
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
  const signIn = await api().post('/api/v1/auth/sign-in/email').send({ email: mine, password: PASSWORD });
  me = signIn.headers['set-cookie'] as unknown as string[];

  // Real business events: one confirmed attendance (Monday 28 Sep) and one draft assessment.
  const ctx = await api().get('/api/v1/faculty/me/academic-context').set('Cookie', me);
  const alloc = Object.fromEntries(ctx.body.data.allocations.map((a: { id: string; group: { name: string } }) => [a.group.name, a.id]));
  const session = (await api().post('/api/v1/class-sessions').set('Cookie', me).send({ allocationId: alloc['CSE 3A'], date: '2026-09-28', startTime: '09:00' })).body.data.id;
  const preview = await api().post(`/api/v1/class-sessions/${session}/attendance/preview`).set('Cookie', me).send({ mode: 'ABSENT', text: '002' });
  const confirmed = await api().post(`/api/v1/class-sessions/${session}/attendance/confirm`).set('Cookie', me).send({ previewId: preview.body.data.previewId, idempotencyKey: `${tag}-confirm`, confirmation: true });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
  attendanceEventId = (await prisma.outboxEvent.findFirstOrThrow({ where: { institutionId, type: 'attendance.submitted' } })).id;
  expect((await api().post('/api/v1/assessments').set('Cookie', me).send({ allocationId: alloc['CSE 3A'], name: 'Quiz 1', type: 'QUIZ', maxMarks: 10 })).status).toBe(201);
});

afterAll(async () => {
  n8n?.close();
  const where = { institutionId };
  await prisma.assessment.deleteMany({ where });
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

describe('outbox relay', () => {
  it('posts each committed event once, ids only, with a verifiable signature', async () => {
    const relay = app.get(OutboxRelay);
    while ((await relay.relay({ url: n8nUrl, secret: SECRET })).sent > 0); // drain everything due, including other data in this database
    const mineSent = received.filter((r) => JSON.parse(r.body).eventId === attendanceEventId);
    expect(mineSent).toHaveLength(1);
    const { headers, body } = mineSent[0];
    expect(JSON.parse(body)).toEqual({ eventId: attendanceEventId, eventType: 'attendance.submitted', occurredAt: expect.any(String), institutionId });
    expect(headers['x-orbyte-signature']).toBe(`sha256=${sign(SECRET, String(headers['x-orbyte-timestamp']), body)}`);
    expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: attendanceEventId } })).dispatchedAt).not.toBeNull();
    expect((await relay.relay({ url: n8nUrl, secret: SECRET })).sent).toBe(0);
  });

  it('backs off after a transient failure and stops at once on a permanent one', async () => {
    const relay = app.get(OutboxRelay);
    const transient = await prisma.outboxEvent.create({ data: { institutionId, type: 'test.transient', payload: {} } });
    const permanent = await prisma.outboxEvent.create({ data: { institutionId, type: 'test.permanent', payload: {} } });
    statusFor.set(transient.id, 503).set(permanent.id, 400);
    const now = new Date();
    await relay.relay({ url: n8nUrl, secret: SECRET }, now);

    const t = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: transient.id } });
    expect(t).toMatchObject({ dispatchedAt: null, attempts: 1, lastError: 'HTTP 503' });
    expect(t.nextAttemptAt!.getTime()).toBe(now.getTime() + 30_000);
    expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: permanent.id } })).attempts).toBe(8);

    const before = received.length;
    await relay.relay({ url: n8nUrl, secret: SECRET }, new Date(now.getTime() + 10_000)); // still backing off
    expect(received.slice(before).map((r) => JSON.parse(r.body).eventId)).not.toContain(transient.id);
    statusFor.delete(transient.id);
    await relay.relay({ url: n8nUrl, secret: SECRET }, new Date(now.getTime() + 31_000));
    expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: transient.id } })).dispatchedAt).not.toBeNull();
    expect(received.slice(before).map((r) => JSON.parse(r.body).eventId)).not.toContain(permanent.id);
  });
});

describe('internal API for n8n', () => {
  it('requires the service token and is not reachable with a user session', async () => {
    expect((await api().get(`/api/v1/internal/notifications/${attendanceEventId}`)).status).toBe(401);
    expect((await internal(`/notifications/${attendanceEventId}`, 'wrong-token')).status).toBe(401);
    expect((await api().get(`/api/v1/internal/notifications/${attendanceEventId}`).set('Cookie', me)).status).toBe(401);
  });

  it('composes the faculty notification on the server, with no student names', async () => {
    const res = await internal(`/notifications/${attendanceEventId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({
      deliver: true,
      channel: 'email',
      recipient: { email: mine, name: 'Me Faculty' },
      subject: 'Attendance saved: S1 CSE 3A, 2026-09-28',
      text: 'Attendance for Theory One (S1), CSE 3A, 2026-09-28 09:00 is saved: 3 present, 1 absent out of 4.',
    });
    expect(res.body.data.url).toMatch(/\/attendance\/[0-9a-f-]{36}$/);
    const unknown = await prisma.outboxEvent.create({ data: { institutionId, type: 'test.unknown', payload: {} } });
    expect((await internal(`/notifications/${unknown.id}`)).body.data).toMatchObject({ deliver: false });
    expect((await internal('/notifications/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('records delivery results in the audit trail', async () => {
    const res = await api().post(`/api/v1/internal/notifications/${attendanceEventId}/delivery`).set('Authorization', `Bearer ${TOKEN}`).send({ channel: 'email', status: 'sent', providerMessageId: '<abc@smtp>' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'notification.sent', entityId: attendanceEventId } })).toBe(1);
    expect((await api().post(`/api/v1/internal/notifications/${attendanceEventId}/delivery`).set('Authorization', `Bearer ${TOKEN}`).send({ channel: 'fax', status: 'sent' })).status).toBe(400);
  });

  it('lists daily reminders only for faculty with pending classes or drafts', async () => {
    const res = await internal('/reminders/daily?date=2026-09-28');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const byEmail = Object.fromEntries(res.body.data.reminders.map((r: { recipient: { email: string } }) => [r.recipient.email, r]));
    // Mine: Monday's class has attendance; Tuesday's lab (22 Sep) does not; one draft assessment.
    expect(byEmail[mine]).toMatchObject({ pending: { classes: 1, drafts: 1 }, subject: 'OrByte: 1 class needs attendance, 1 marks draft to submit' });
    expect(byEmail[mine].text).toContain('- Attendance: L1 CSE 3A - B1, 2026-09-22 14:00');
    expect(byEmail[mine].text).toContain('- Marks: Quiz 1, S1 CSE 3A (draft)');
    expect(byEmail[other]).toMatchObject({ pending: { classes: 1, drafts: 0 } });
    expect((await internal('/reminders/daily?date=28-09-2026')).status).toBe(400);
  });
});
