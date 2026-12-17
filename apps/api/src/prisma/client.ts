import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env } from '../config.js';

/**
 * Per-request tenant for PostgreSQL row-level security (D12). main.ts opens an empty store per request;
 * FacultyService.me fills in the institution once the signed-in faculty member is known.
 */
export const tenant = new AsyncLocalStorage<{ institutionId?: string }>();

type Done = (err: Error | undefined, client?: pg.PoolClient, release?: (err?: Error | boolean) => void) => void;

const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
const checkout = pool.connect.bind(pool) as () => Promise<pg.PoolClient>;
/**
 * Stamps every checked-out connection with the caller's institution, or clears it when there is none (no leak between requests).
 * pg calls connect with a callback (pool.query) and Prisma without one (transactions); both get the stamped client.
 */
pool.connect = ((cb?: Done) => {
  const institutionId = tenant.getStore()?.institutionId ?? ''; // read now, in the caller's async context
  // shortcut: one extra round trip per checkout; move to a Prisma extension if latency matters at scale
  const ready = checkout().then(async (client) => {
    try {
      await client.query("SELECT set_config('app.institution_id', $1, false)", [institutionId]);
      return client;
    } catch (e) {
      client.release(e as Error);
      throw e;
    }
  });
  if (cb) ready.then((client) => cb(undefined, client, client.release.bind(client)), (e: Error) => cb(e));
  return ready;
}) as pg.Pool['connect'];

/** Single shared client: Better Auth and Nest services must use the same pool. */
export const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
