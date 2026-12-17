import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));
const TOKEN = 'test-service-token-0123456789abcdef0123';
process.env.N8N_SERVICE_TOKEN = TOKEN; // read once when config loads, so before the app is imported

const { createApp } = await import('../src/main.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `wa${Date.now()}`;
const INST = `${tag}-I`;
const TERM = 'T1';
const PHONE = `91${String(Date.now()).slice(-10)}`;
const mine = `${tag}-me@x.test`;
const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};
// Every day has a class at 00:00 (always started) and one at 23:58 (not started), so the test does not depend on the clock.
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const files = {
  terms: csv('academic_year,name,start_date,end_date,is_current', `2020-35,${TERM},2020-01-01,2035-12-31,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY', 'S2,Theory Two,CSE,THEORY'),
  faculty: csv('email,name,department,phone', `${mine},Me Faculty,CSE,+${PHONE.slice(0, 2)} ${PHONE.slice(2)}`),
  students: csv('usn,name,term,section', `1XX26CS001,Asha Secretname,${TERM},CSE-3-A`, `1XX26CS002,Ravi Hiddenname,${TERM},CSE-3-A`, `1XX26CS003,Third Student,${TERM},CSE-3-A`),
  allocations: csv('term,subject,faculty_email,group', `${TERM},S1,${mine},CSE 3A`, `${TERM},S2,${mine},CSE 3A`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room', ...days.flatMap((d) => [`${TERM},S1,${mine},CSE 3A,${d},00:00,00:30,R1`, `${TERM},S2,${mine},CSE 3A,${d},23:58,23:59,R1`])),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let institutionId: string;
let n = 0;
const replies: string[] = [];

/** Sends one WhatsApp message the way n8n section 3 does. */
async function send(text: string | null, opts: { from?: string; id?: string; token?: string } = {}) {
  const id = opts.id ?? `wamid.${tag}.${++n}`;
  const message = text === null ? { id, from: opts.from ?? PHONE, type: 'image' } : { id, from: opts.from ?? PHONE, type: 'text', text: { body: text } };
  const res = await request(server)
    .post('/api/v1/internal/whatsapp/inbound')
    .set('Authorization', `Bearer ${opts.token ?? TOKEN}`)
    .set('Idempotency-Key', id)
    .send({ source: 'n8n:OrByte', providerMessageId: id, receivedAt: new Date().toISOString(), event: { metadata: {}, contacts: [], messages: [message] } });
  const reply = res.body?.data?.reply?.text ?? null;
  if (reply) replies.push(reply);
  return { status: res.status, reply: reply as string | null, id };
}

beforeAll(async () => {
  institutionId = (await prisma.institution.create({ data: { name: 'WhatsApp E2E', code: INST } })).id;
  const report = await importAcademicData(INST, files, { commit: true });
  expect(report.errors).toEqual([]);
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
});

afterAll(async () => {
  const where = { institutionId };
  await prisma.whatsappMessage.deleteMany({ where: { OR: [{ faculty: where }, { sender: { startsWith: '0000' } }] } });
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

describe('WhatsApp inbound', () => {
  it('requires the service token', async () => {
    expect((await send('HELP', { token: 'wrong-token-0123456789abcdef0123456' })).status).toBe(401);
  });

  it('stays silent for numbers that are not linked to a faculty member', async () => {
    const res = await send('HELP', { from: '0000111122' });
    expect(res).toMatchObject({ status: 200, reply: null });
  });

  it('answers HELP and refuses non-text messages', async () => {
    expect((await send('help')).reply).toContain('ABSENT: 006');
    expect((await send(null)).reply).toBe('Only text messages are supported. Send HELP for the commands.');
  });

  it('previews for the class that has started, and a redelivery does not preview twice', async () => {
    const first = await send('ABSENT: 002');
    expect(first.reply).toContain('Preview for S1 CSE 3A');
    expect(first.reply).toContain('3 students: 2 present, 1 absent.');
    expect(first.reply).toContain('Absent: 1XX26CS002');
    expect(first.reply).toContain('Reply CONFIRM');
    const again = await send('ABSENT: 002', { id: first.id });
    expect(again.reply).toBe(first.reply);
    expect(await prisma.attendanceSubmission.count({ where: { institutionId, status: 'PREVIEWED' } })).toBe(1);
  });

  it('saves on CONFIRM, once, even when the confirmation is redelivered', async () => {
    const ok = await send('CONFIRM');
    expect(ok.reply).toMatch(/^Saved: 2 present, 1 absent\./);
    expect((await send('CONFIRM', { id: ok.id })).reply).toBe(ok.reply);
    expect(await prisma.attendanceRecord.count({ where: { institutionId } })).toBe(3);
    expect(await prisma.auditLog.count({ where: { institutionId, action: { startsWith: 'attendance' } } })).toBeGreaterThan(0);
    expect((await send('CONFIRM')).reply).toBe('There is no preview to confirm. Send ABSENT: … first.');
    expect((await send('ABSENT: 001')).reply).toContain('No class that has started today still needs attendance.');
  });

  it('lists classes, takes a class number, reports problems, and cancels', async () => {
    const list = (await send('CLASSES')).reply!;
    expect(list).toContain('1. 00:00 S1 CSE 3A (attendance taken)');
    expect(list).toContain('2. 23:58 S2 CSE 3A');
    expect((await send('1 ABSENT: 001')).reply).toContain('is already saved');
    const bad = (await send('2 ABSENT: 999, 001 001')).reply!;
    expect(bad).toContain('Not saved.');
    expect(bad).toContain('999 is not in this class');
    expect(bad).toContain('001 is listed twice');
    expect((await send('2 ABSENT: NONE')).reply).toContain('Everyone is present.');
    expect((await send('CANCEL')).reply).toBe('Preview discarded. Nothing was saved.');
    expect((await send('CONFIRM')).reply).toBe('There is no preview to confirm. Send ABSENT: … first.');
    expect((await send('9 ABSENT: 001')).reply).toBe('There is no class 9 today. Send CLASSES to see the list.');
    expect((await send('good morning')).reply).toContain('I did not understand that.');
  });

  it('never puts student names in a reply', () => {
    expect(replies.length).toBeGreaterThan(5);
    for (const r of replies) for (const name of ['Secretname', 'Hiddenname']) expect(r).not.toContain(name);
  });

  it('refuses to link one phone number to two faculty accounts', async () => {
    const report = await importAcademicData(INST, { faculty: csv('email,name,department,phone', `${tag}-two@x.test,Two,CSE,${PHONE}`) }, { commit: false });
    expect(JSON.stringify(report.errors)).toContain('already linked to another faculty account');
  });
});
