// Local/dev seed: demo institution, a sign-in-ready demo faculty, then synthetic academic data (prisma/demo-data/*.csv)
// loaded through the same importer operators use (D3). Other demo faculty get set-password emails.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { auth } from '../src/auth/auth.js';
import { env } from '../src/config.js';
import { importAcademicData, readCsvFolder } from '../src/imports/academic-import.js';
import { prisma } from '../src/prisma/client.js';

const FACULTY_EMAIL = process.env.SEED_FACULTY_EMAIL ?? 'faculty@demo.orbyte.local';
// Dev-only convenience login; unset = random unusable password + set-password email (production path).
const DEV_PASSWORD = env.NODE_ENV === 'production' ? undefined : process.env.SEED_FACULTY_PASSWORD;

const institution = await prisma.institution.upsert({
  where: { code: 'DEMO' },
  update: {},
  create: { name: 'OrByte Demo Institute of Technology', code: 'DEMO' },
});
const department = await prisma.department.upsert({
  where: { institutionId_code: { institutionId: institution.id, code: 'AIML' } },
  update: {},
  create: { institutionId: institution.id, name: 'Artificial Intelligence & Machine Learning', code: 'AIML' },
});

const existing = await prisma.user.findUnique({ where: { email: FACULTY_EMAIL } });
if (!existing) {
  const ctx = await auth.$context;
  const id = crypto.randomUUID();
  const user = await prisma.user.create({
    data: {
      id, name: 'Demo Faculty', email: FACULTY_EMAIL, emailVerified: true, institutionId: institution.id,
      accounts: { create: { id: crypto.randomUUID(), accountId: id, providerId: 'credential', password: await ctx.password.hash(DEV_PASSWORD ?? randomBytes(24).toString('hex')) } },
      facultyProfile: { create: { institutionId: institution.id, departmentId: department.id, employeeCode: 'DEMO-F001', designation: 'Assistant Professor' } },
    },
  });
  if (!DEV_PASSWORD) await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: `${env.WEB_APP_URL}/reset-password` } });
  console.log(DEV_PASSWORD ? `Seeded ${FACULTY_EMAIL} with the SEED_FACULTY_PASSWORD from .env.` : `Seeded ${FACULTY_EMAIL}. Set-password email sent.`);
} else {
  console.log(`${FACULTY_EMAIL} already exists.`);
}

const report = await importAcademicData('DEMO', readCsvFolder(fileURLToPath(new URL('./demo-data', import.meta.url))), { commit: true });
if (!report.committed) throw new Error(`Demo import failed: ${JSON.stringify(report.errors, null, 2)}`);
console.log('Demo academic data loaded:', JSON.stringify(report.counts));
await prisma.$disconnect();
