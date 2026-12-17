/**
 * Load test for the spec's peak: a whole department taking attendance at the same moment (DEPLOYMENT.md §7).
 * Builds a throwaway institution through the normal importer, then every faculty member at once:
 * signs in → today's classes → opens the session → previews an absent list → confirms → reads the register.
 * Deletes the institution afterwards. Run against a running API:
 *   node --import @swc-node/register/esm-register scripts/load-test.ts [--faculty 40] [--students 60] [--api http://localhost:3000]
 * Sign-in rate limits only apply with NODE_ENV=production, so run it against a dev or staging API.
 */
import { randomBytes } from 'node:crypto';
import { auth } from '../src/auth/auth.js';
import { env } from '../src/config.js';
import { importAcademicData } from '../src/imports/academic-import.js';
import { prisma } from '../src/prisma/client.js';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : fallback;
};
const FACULTY = Number(arg('faculty', '40'));
const STUDENTS = Number(arg('students', '60'));
const API = `${arg('api', 'http://localhost:3000')}/api/v1`;
const CODE = `LOAD${Date.now()}`;
const PASSWORD = randomBytes(18).toString('base64url'); // this run only, never printed
const pad = (n: number, w: number) => String(n).padStart(w, '0');
const csv = (keys: string[], rows: string[][]) => rows.map((r) => Object.fromEntries(r.map((v, i) => [keys[i]!, v])));

const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date());
const faculty = Array.from({ length: FACULTY }, (_, i) => ({ email: `load-f${pad(i + 1, 3)}@${CODE.toLowerCase()}.test`, subject: `LD${pad(i + 1, 3)}`, section: `LD-3-S${i + 1}`, group: `LD 3S${i + 1}` }));

const timings: Record<string, number[]> = {};
let errors = 0;
const errorSamples: string[] = [];

async function call(step: string, path: string, init: RequestInit & { cookie?: string } = {}) {
  const started = performance.now();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', origin: env.WEB_APP_URL, ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers },
  });
  const body = await res.text();
  (timings[step] ??= []).push(performance.now() - started);
  if (!res.ok) {
    errors++;
    if (errorSamples.length < 5) errorSamples.push(`${step} ${res.status} ${body.slice(0, 200)}`);
    throw new Error(`${step} failed with ${res.status}`);
  }
  return { res, json: body ? JSON.parse(body) : null };
}

async function takeAttendance(f: (typeof faculty)[number], n: number) {
  const signIn = await call('sign in', '/auth/sign-in/email', { method: 'POST', body: JSON.stringify({ email: f.email, password: PASSWORD }) });
  const cookie = signIn.res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const { json: today } = await call("today's classes", '/timetable/today', { cookie });
  const slot = today.data.classes[0];
  const { json: opened } = await call('open session', '/class-sessions', { method: 'POST', cookie, body: JSON.stringify({ allocationId: slot.allocationId, date: today.data.date, startTime: slot.startTime }) });
  const sessionId = opened.data.id;
  const absent = [1, 5, 9, 17].map((x) => pad(((x + n) % STUDENTS) + 1, 3)).join(', ');
  const { json: preview } = await call('preview', `/class-sessions/${sessionId}/attendance/preview`, { method: 'POST', cookie, body: JSON.stringify({ text: `ABSENT: ${absent}` }) });
  await call('confirm', `/class-sessions/${sessionId}/attendance/confirm`, { method: 'POST', cookie, body: JSON.stringify({ previewId: preview.data.previewId, idempotencyKey: `load-${sessionId}`, confirmation: true }) });
  await call('register', `/attendance/register?allocationId=${slot.allocationId}`, { cookie });
}

const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;

async function setup() {
  await prisma.institution.create({ data: { name: 'Load test (temporary)', code: CODE } });
  const report = await importAcademicData(CODE, {
    terms: csv(['academic_year', 'name', 'start_date', 'end_date', 'is_current'], [['2026-27', 'LT', '2026-01-01', '2027-12-31', 'yes']]),
    departments: csv(['code', 'name'], [['LD', 'Load Department']]),
    subjects: csv(['code', 'name', 'department', 'kind'], faculty.map((f) => [f.subject, `Subject ${f.subject}`, 'LD', 'THEORY'])),
    faculty: csv(['email', 'name', 'department'], faculty.map((f, i) => [f.email, `Load Faculty ${i + 1}`, 'LD'])),
    students: csv(['usn', 'name', 'term', 'section'], faculty.flatMap((f, i) => Array.from({ length: STUDENTS }, (_, j) => [`1LT${pad(i + 1, 3)}${pad(j + 1, 3)}`, `Load Student ${i + 1}-${j + 1}`, 'LT', f.section]))),
    allocations: csv(['term', 'subject', 'faculty_email', 'group'], faculty.map((f) => ['LT', f.subject, f.email, f.group])),
    timetable: csv(['term', 'subject', 'faculty_email', 'group', 'day', 'start', 'end', 'room'], faculty.map((f) => ['LT', f.subject, f.email, f.group, weekday, '00:00', '00:50', 'R1'])),
  }, { commit: true });
  if (report.errors.length) throw new Error(`import failed: ${JSON.stringify(report.errors.slice(0, 3))}`);
  const hash = await (await auth.$context).password.hash(PASSWORD);
  await prisma.account.updateMany({ where: { providerId: 'credential', user: { email: { in: faculty.map((f) => f.email) } } }, data: { password: hash } });
}

async function cleanup() {
  const inst = await prisma.institution.findUnique({ where: { code: CODE } });
  if (!inst) return;
  const where = { institutionId: inst.id };
  await prisma.attendanceRecordVersion.deleteMany({ where: { record: where } });
  await prisma.attendanceRecord.deleteMany({ where });
  await prisma.attendanceSubmission.deleteMany({ where });
  await prisma.auditLog.deleteMany({ where });
  await prisma.outboxEvent.deleteMany({ where });
  await prisma.classSession.deleteMany({ where });
  await prisma.subjectAllocation.deleteMany({ where }); // timetable entries cascade
  await prisma.teachingGroup.deleteMany({ where }); // members cascade
  await prisma.studentEnrollment.deleteMany({ where: { student: where } });
  await prisma.student.deleteMany({ where });
  await prisma.section.deleteMany({ where });
  await prisma.academicTerm.deleteMany({ where });
  await prisma.subject.deleteMany({ where });
  await prisma.user.deleteMany({ where });
  await prisma.department.deleteMany({ where });
  await prisma.institution.delete({ where: { id: inst.id } });
}

try {
  console.log(`Setting up ${FACULTY} faculty × ${STUDENTS} students (${CODE})…`);
  await setup();
  console.log(`All ${FACULTY} faculty take attendance at the same moment…`);
  const started = performance.now();
  const results = await Promise.allSettled(faculty.map((f, n) => takeAttendance(f, n)));
  const wall = (performance.now() - started) / 1000;
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  const inst = await prisma.institution.findUniqueOrThrow({ where: { code: CODE } });
  const records = await prisma.attendanceRecord.count({ where: { institutionId: inst.id } });

  console.log(`\n${ok}/${FACULTY} completed the whole flow in ${wall.toFixed(1)} s; ${errors} failed requests; ${records} attendance records saved (expected ${ok * STUDENTS}).\n`);
  console.log('step              n    p50 ms   p95 ms   max ms');
  for (const [step, xs] of Object.entries(timings)) {
    xs.sort((a, b) => a - b);
    console.log(`${step.padEnd(16)} ${String(xs.length).padStart(3)} ${pct(xs, 50).toFixed(0).padStart(8)} ${pct(xs, 95).toFixed(0).padStart(8)} ${xs.at(-1)!.toFixed(0).padStart(8)}`);
  }
  for (const s of errorSamples) console.log(`error: ${s}`);
  process.exitCode = ok === FACULTY && records === ok * STUDENTS ? 0 : 1;
} finally {
  await cleanup();
  await prisma.$disconnect();
}
