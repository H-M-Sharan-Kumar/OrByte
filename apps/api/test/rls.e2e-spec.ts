// Row-level security (D12): the per-connection tenant stamp and the policies themselves.
// The dev database user is a superuser (RLS never applies to it), so policy checks switch to a plain role inside a transaction.
const { prisma, tenant } = await import('../src/prisma/client.js');

const tag = `rls${Date.now()}`;
const PROBE = 'orbyte_rls_probe';
let A: string;
let B: string;
let deptA: string;
let deptB: string;
let superuser = true; // a non-superuser connection is already subject to RLS, so it needs no role switch

const setting = async () => (await prisma.$queryRaw<{ v: string }[]>`SELECT current_setting('app.institution_id', true) AS v`)[0]!.v ?? '';

/** Runs fn as the plain probe role, with app.institution_id set for this transaction only. */
const asProbe = <T>(institutionId: string, fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) =>
  prisma.$transaction(async (tx) => {
    if (superuser) await tx.$executeRawUnsafe(`SET LOCAL ROLE ${PROBE}`);
    await tx.$executeRaw`SELECT set_config('app.institution_id', ${institutionId}, true)`;
    return fn(tx);
  });

beforeAll(async () => {
  A = (await prisma.institution.create({ data: { name: 'RLS A', code: `${tag}-A` } })).id;
  B = (await prisma.institution.create({ data: { name: 'RLS B', code: `${tag}-B` } })).id;
  deptA = (await prisma.department.create({ data: { institutionId: A, code: 'D', name: 'Dept A' } })).id;
  deptB = (await prisma.department.create({ data: { institutionId: B, code: 'D', name: 'Dept B' } })).id;
  superuser = (await prisma.$queryRaw<{ v: string }[]>`SELECT current_setting('is_superuser') AS v`)[0]!.v === 'on';
  if (!superuser) return;
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${PROBE}') THEN CREATE ROLE ${PROBE} NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$`);
  await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${PROBE}`);
  await prisma.$executeRawUnsafe(`GRANT SELECT, INSERT ON departments TO ${PROBE}`);
});

afterAll(async () => {
  await prisma.department.deleteMany({ where: { institutionId: { in: [A, B] } } });
  await prisma.institution.deleteMany({ where: { id: { in: [A, B] } } });
});

describe('tenant stamp on pooled connections', () => {
  it('is empty outside a request and set inside one, including transactions', async () => {
    expect(await setting()).toBe('');
    await tenant.run({ institutionId: A }, async () => {
      expect(await setting()).toBe(A);
      expect(await prisma.$transaction(async (tx) => (await tx.$queryRaw<{ v: string }[]>`SELECT current_setting('app.institution_id', true) AS v`)[0]!.v)).toBe(A);
    });
  });

  it('takes effect when the faculty lookup fills the store mid-request', async () => {
    await tenant.run({}, async () => {
      expect(await setting()).toBe('');
      tenant.getStore()!.institutionId = B; // what FacultyService.me does
      expect(await setting()).toBe(B);
    });
  });

  it('does not leak to the next user of the same connection', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => tenant.run({ institutionId: i % 2 ? A : B }, async () => expect(await setting()).toBe(i % 2 ? A : B))));
    for (let i = 0; i < 10; i++) expect(await setting()).toBe('');
  });
});

describe('policies', () => {
  const both = () => ({ where: { id: { in: [deptA, deptB] } }, select: { id: true } });

  it('only shows rows of the stamped institution, even without an institution filter', async () => {
    expect(await asProbe(A, (tx) => tx.department.findMany(both()))).toEqual([{ id: deptA }]);
    expect(await asProbe(B, (tx) => tx.department.findMany(both()))).toEqual([{ id: deptB }]);
  });

  it('shows everything when no institution is stamped (sign-in, importer, outbox)', async () => {
    expect(await asProbe('', (tx) => tx.department.count({ where: { id: { in: [deptA, deptB] } } }))).toBe(2);
  });

  it('refuses to write a row into another institution', async () => {
    await expect(asProbe(A, (tx) => tx.department.create({ data: { institutionId: B, code: 'X', name: 'Smuggled' } }))).rejects.toThrow(/row-level security/i);
    expect(await prisma.department.count({ where: { institutionId: B, code: 'X' } })).toBe(0);
  });
});
