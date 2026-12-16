import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

vi.mock('../src/mail/mailer.js', () => ({ mailer: { send: async () => undefined } }));

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');
const { importAcademicData } = await import('../src/imports/academic-import.js');

const tag = `e2e${Date.now()}`;
const INST = `${tag}-I`;
const PASSWORD = 'correct-horse-battery';
const TERM = 'T1';
const mine = `${tag}-me@x.test`;
const other = `${tag}-other@x.test`;

const csv = (header: string, ...rows: string[]) => {
  const keys = header.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
};

// 6 students: 001-004 in section A, 005-006 in section B. Batch A-B1 = 001,002. Elective = 003 (A) + 005 (B).
const files = {
  terms: csv('academic_year,name,start_date,end_date,is_current', `2026-27,${TERM},2026-08-03,2027-01-16,yes`),
  departments: csv('code,name', 'CSE,Computer Science'),
  subjects: csv('code,name,department,kind', 'S1,Theory One,CSE,THEORY', 'L1,Lab One,CSE,LAB', 'E1,Elective One,CSE,THEORY'),
  faculty: csv('email,name,department', `${mine},Me,CSE`, `${other},Other,CSE`),
  students: csv('usn,name,term,section', ...[1, 2, 3, 4, 5, 6].map((i) => `1XX26CS00${i},Student ${i},${TERM},CSE-3-${i <= 4 ? 'A' : 'B'}`)),
  groups: csv('term,kind,name,section,usn',
    `${TERM},BATCH,CSE 3A - B1,CSE-3-A,1XX26CS001`, `${TERM},BATCH,CSE 3A - B1,CSE-3-A,1XX26CS002`,
    `${TERM},ELECTIVE,Elective E1,,1XX26CS003`, `${TERM},ELECTIVE,Elective E1,,1XX26CS005`),
  allocations: csv('term,subject,faculty_email,group',
    `${TERM},S1,${mine},CSE 3A`, `${TERM},L1,${mine},CSE 3A - B1`, `${TERM},E1,${mine},Elective E1`, `${TERM},S1,${other},CSE 3B`),
  timetable: csv('term,subject,faculty_email,group,day,start,end,room',
    `${TERM},S1,${mine},CSE 3A,Mon,09:00,10:00,R1`, `${TERM},S1,${mine},CSE 3A,Wed,09:00,10:00,R1`,
    `${TERM},L1,${mine},CSE 3A - B1,Tue,14:00,16:00,Lab`, `${TERM},S1,${other},CSE 3B,Mon,09:00,10:00,R2`),
  holidays: csv('date,name', '2026-08-05,Test Holiday'),
};

let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;
let me: string[];
let them: string[];

async function signIn(email: string) {
  const res = await request(server).post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as string[];
}

beforeAll(async () => {
  await prisma.institution.create({ data: { name: 'Academic E2E', code: INST } });
  const report = await importAcademicData(INST, files, { commit: true });
  expect(report.errors).toEqual([]);
  expect(report.committed).toBe(true);
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await prisma.account.updateMany({ where: { user: { email: { in: [mine, other] } } }, data: { password: hash } });
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
  me = await signIn(mine);
  them = await signIn(other);
});

afterAll(async () => {
  const inst = await prisma.institution.findUnique({ where: { code: INST } });
  if (inst) {
    const where = { institutionId: inst.id };
    await prisma.classSession.deleteMany({ where });
    await prisma.subjectAllocation.deleteMany({ where });
    await prisma.teachingGroup.deleteMany({ where });
    await prisma.studentEnrollment.deleteMany({ where: { student: where } });
    await prisma.student.deleteMany({ where });
    await prisma.section.deleteMany({ where });
    await prisma.academicTerm.deleteMany({ where });
    await prisma.holiday.deleteMany({ where });
    await prisma.subject.deleteMany({ where });
    await prisma.user.deleteMany({ where });
    await prisma.department.deleteMany({ where });
    await prisma.institution.delete({ where: { id: inst.id } });
  }
  await app?.close();
  await prisma.$disconnect();
});

describe('operator import', () => {
  it('dry run reports counts but saves nothing', async () => {
    const extra = { departments: csv('code,name', `${tag.toUpperCase()},Dry Run Dept`) };
    const report = await importAcademicData(INST, extra, { commit: false });
    expect(report).toMatchObject({ committed: false, errors: [], counts: { departments: { created: 1, updated: 0 } } });
    expect(await prisma.department.count({ where: { code: tag.toUpperCase() } })).toBe(0);
  });

  it('any row error rolls the whole import back and names the row', async () => {
    const bad = {
      departments: csv('code,name', 'NEWDEPT,Should Not Persist'),
      students: csv('usn,name,term,section', `1XX26CS009,Ok,${TERM},CSE-3-A`, `bad usn!,Broken,${TERM},CSE-3-A`),
    };
    const report = await importAcademicData(INST, bad, { commit: true });
    expect(report.committed).toBe(false);
    expect(report.errors).toEqual([expect.objectContaining({ file: 'students', row: 3 })]);
    expect(await prisma.department.count({ where: { code: 'NEWDEPT' } })).toBe(0);
  });
});

describe('academic context', () => {
  it('lists only the caller\'s allocations with their groups and timetable', async () => {
    const res = await request(server).get('/api/v1/faculty/me/academic-context').set('Cookie', me);
    expect(res.status).toBe(200);
    expect(res.body.data.term.name).toBe(TERM);
    const groups = res.body.data.allocations.map((a: { group: { name: string } }) => a.group.name).sort();
    expect(groups).toEqual(['CSE 3A', 'CSE 3A - B1', 'Elective E1']);
  });

  it('expands the timetable, skipping holidays', async () => {
    // Mon 3 Aug .. Wed 5 Aug: Mon 09:00 S1, Tue 14:00 L1; Wed 5 Aug is a holiday
    const res = await request(server).get('/api/v1/timetable?from=2026-08-03&to=2026-08-05').set('Cookie', me);
    expect(res.status).toBe(200);
    expect(res.body.data.map((x: { date: string; startTime: string; subject: { code: string } }) => `${x.date} ${x.startTime} ${x.subject.code}`)).toEqual([
      '2026-08-03 09:00 S1',
      '2026-08-04 14:00 L1',
    ]);
  });

  it('rejects an invalid range', async () => {
    const res = await request(server).get('/api/v1/timetable?from=2026-08-03&to=2026-12-31').set('Cookie', me);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('class sessions and rosters', () => {
  let ids: Record<string, string>;

  beforeAll(async () => {
    const ctx = await request(server).get('/api/v1/faculty/me/academic-context').set('Cookie', me);
    ids = Object.fromEntries(ctx.body.data.allocations.map((a: { id: string; group: { name: string } }) => [a.group.name, a.id]));
  });

  const open = (cookie: string[], body: object) => request(server).post('/api/v1/class-sessions').set('Cookie', cookie).send(body);
  const usns = (res: request.Response) => res.body.data.students.map((s: { usn: string }) => s.usn);

  it('opens a timetabled session idempotently and returns the section roster', async () => {
    const first = await open(me, { allocationId: ids['CSE 3A'], date: '2026-08-03', startTime: '09:00' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.data).toMatchObject({ kind: 'SCHEDULED', endTime: '10:00' });
    const again = await open(me, { allocationId: ids['CSE 3A'], date: '2026-08-03', startTime: '09:00' });
    expect(again.body.data.id).toBe(first.body.data.id);

    const roster = await request(server).get(`/api/v1/class-sessions/${first.body.data.id}/roster`).set('Cookie', me);
    expect(usns(roster)).toEqual(['1XX26CS001', '1XX26CS002', '1XX26CS003', '1XX26CS004']);
  });

  it('uses batch and elective membership for their rosters', async () => {
    const lab = await open(me, { allocationId: ids['CSE 3A - B1'], date: '2026-08-04', startTime: '14:00' });
    const labRoster = await request(server).get(`/api/v1/class-sessions/${lab.body.data.id}/roster`).set('Cookie', me);
    expect(usns(labRoster)).toEqual(['1XX26CS001', '1XX26CS002']);

    const el = await open(me, { allocationId: ids['Elective E1'], date: '2026-08-06', startTime: '15:00', endTime: '16:00' });
    expect(el.body.data.kind).toBe('EXTRA');
    const elRoster = await request(server).get(`/api/v1/class-sessions/${el.body.data.id}/roster`).set('Cookie', me);
    expect(usns(elRoster)).toEqual(['1XX26CS003', '1XX26CS005']);
  });

  it('requires endTime for extra sessions and refuses future dates', async () => {
    expect((await open(me, { allocationId: ids['CSE 3A'], date: '2026-08-06', startTime: '15:00' })).status).toBe(400);
    expect((await open(me, { allocationId: ids['CSE 3A'], date: '2099-01-05', startTime: '09:00' })).status).toBe(400);
  });

  it('hides other faculty\'s sessions, allocations and students', async () => {
    const mineSession = await open(me, { allocationId: ids['CSE 3A'], date: '2026-08-03', startTime: '09:00' });
    expect((await request(server).get(`/api/v1/class-sessions/${mineSession.body.data.id}/roster`).set('Cookie', them)).status).toBe(404);
    expect((await open(them, { allocationId: ids['CSE 3A'], date: '2026-08-03', startTime: '09:00' })).status).toBe(404);

    // Section B student 006 is taught only by the other faculty
    const s006 = await prisma.student.findFirstOrThrow({ where: { usn: '1XX26CS006', institution: { code: INST } } });
    expect((await request(server).get(`/api/v1/students/${s006.id}`).set('Cookie', me)).status).toBe(404);
    expect((await request(server).get(`/api/v1/students/${s006.id}`).set('Cookie', them)).status).toBe(200);
  });

  it('lists and searches the caller\'s students across all their groups', async () => {
    const all = await request(server).get('/api/v1/students').set('Cookie', me);
    expect(all.body.data.map((s: { usn: string }) => s.usn)).toEqual(['1XX26CS001', '1XX26CS002', '1XX26CS003', '1XX26CS004', '1XX26CS005']);
    const found = await request(server).get('/api/v1/students?q=cs005').set('Cookie', me);
    expect(found.body.data.map((s: { usn: string }) => s.usn)).toEqual(['1XX26CS005']);
  });
});
