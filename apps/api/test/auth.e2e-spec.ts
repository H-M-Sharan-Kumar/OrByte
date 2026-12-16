import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

// Capture outgoing mail instead of using SMTP.
const sent: { to: string; subject: string; text: string }[] = [];
vi.mock('../src/mail/mailer.js', () => ({
  mailer: { send: async (to: string, subject: string, text: string) => void sent.push({ to, subject, text }) },
}));

const { createApp } = await import('../src/main.js');
const { auth } = await import('../src/auth/auth.js');
const { prisma } = await import('../src/prisma/client.js');

const PASSWORD = 'correct-horse-battery';
const tag = `e2e${Date.now()}`;
let app: INestApplication;
let server: ReturnType<INestApplication['getHttpServer']>;

async function makeUser(opts: { email: string; institutionId: string; role?: 'FACULTY' | 'OPERATOR'; profile?: boolean }) {
  const ctx = await auth.$context;
  const id = crypto.randomUUID();
  return prisma.user.create({
    data: {
      id, name: 'Test User', email: opts.email, emailVerified: true,
      institutionId: opts.institutionId, role: opts.role ?? 'FACULTY',
      accounts: { create: { id: crypto.randomUUID(), accountId: id, providerId: 'credential', password: await ctx.password.hash(PASSWORD) } },
      facultyProfile: opts.profile === false ? undefined : { create: { institutionId: opts.institutionId } },
    },
  });
}

async function signIn(email: string) {
  const res = await request(server).post('/api/v1/auth/sign-in/email').send({ email, password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as string[];
}

let instA: { id: string };
const emails = { faculty: `${tag}-f@a.test`, operator: `${tag}-op@a.test`, noProfile: `${tag}-np@a.test`, otherInst: `${tag}-f@b.test` };

beforeAll(async () => {
  instA = await prisma.institution.create({ data: { name: 'Inst A', code: `${tag}-A` } });
  const instB = await prisma.institution.create({ data: { name: 'Inst B', code: `${tag}-B` } });
  await makeUser({ email: emails.faculty, institutionId: instA.id });
  await makeUser({ email: emails.operator, institutionId: instA.id, role: 'OPERATOR', profile: false });
  await makeUser({ email: emails.noProfile, institutionId: instA.id, profile: false });
  await makeUser({ email: emails.otherInst, institutionId: instB.id });
  app = await createApp();
  await app.init();
  server = app.getHttpServer();
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
  await prisma.institution.deleteMany({ where: { code: { startsWith: tag } } });
  await app?.close();
  await prisma.$disconnect();
});

describe('health', () => {
  it('liveness and readiness are public and enveloped', async () => {
    const health = await request(server).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.body.data).toEqual({ status: 'ok' });
    expect(health.body.meta.requestId).toBe(health.headers['x-request-id']);
    const ready = await request(server).get('/api/v1/ready');
    expect(ready.body.data.checks.database).toBe('ok');
  });
});

describe('authentication', () => {
  it('rejects protected routes without a session using the error envelope', async () => {
    const res = await request(server).get('/api/v1/faculty/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('does not allow public sign-up (accounts are provisioned)', async () => {
    const res = await request(server).post('/api/v1/auth/sign-up/email').send({ email: `${tag}-new@a.test`, password: PASSWORD, name: 'X' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.user.findUnique({ where: { email: `${tag}-new@a.test` } })).toBeNull();
  });

  it('rejects a wrong password', async () => {
    const res = await request(server).post('/api/v1/auth/sign-in/email').send({ email: emails.faculty, password: 'wrong-password-123' });
    expect(res.status).toBe(401);
  });

  it('sends a set-password email for a provisioned account', async () => {
    const res = await request(server).post('/api/v1/auth/request-password-reset').send({ email: emails.faculty, redirectTo: 'http://localhost:3001/reset-password' });
    expect(res.status).toBe(200);
    expect(sent.some((m) => m.to === emails.faculty && m.text.includes('/reset-password?token='))).toBe(true);
  });
});

describe('faculty context', () => {
  it('returns the signed-in faculty in their own institution', async () => {
    const cookie = await signIn(emails.faculty);
    const res = await request(server).get('/api/v1/faculty/me').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(emails.faculty);
    expect(res.body.data.user.institution.id).toBe(instA.id);
  });

  it('forbids operator accounts and accounts without a faculty profile', async () => {
    for (const email of [emails.operator, emails.noProfile]) {
      const res = await request(server).get('/api/v1/faculty/me').set('Cookie', await signIn(email));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('validates profile updates and records first-login verification', async () => {
    const cookie = await signIn(emails.faculty);
    const bad = await request(server).patch('/api/v1/faculty/me').set('Cookie', cookie).send({ phone: 'call me', institutionId: 'x' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const ok = await request(server).patch('/api/v1/faculty/me').set('Cookie', cookie).send({ phone: '+91 98450 00000', confirmProfile: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data.phone).toBe('+91 98450 00000');
    expect(ok.body.data.profileVerifiedAt).toBeTruthy();
  });
});
