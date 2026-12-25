// Applies drizzle/*.sql in journal order, once each. Plain Node + pg so it runs inside the production image
// (which has no tsx/drizzle-kit). Bookkeeping matches drizzle's migrator: drizzle.__drizzle_migrations(hash, created_at).
// Run: node scripts/migrate.mjs   (needs DATABASE_URL)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "drizzle");
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const { entries } = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8"));

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("BEGIN");
  // One migrator at a time (two containers starting together).
  await client.query("SELECT pg_advisory_xact_lock(727274)");
  await client.query('CREATE SCHEMA IF NOT EXISTS drizzle');
  await client.query('CREATE TABLE IF NOT EXISTS drizzle."__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)');
  const { rows } = await client.query('SELECT max(created_at) AS last FROM drizzle."__drizzle_migrations"');
  const last = Number(rows[0].last ?? 0);
  let applied = 0;
  for (const e of entries) {
    if (e.when <= last) continue;
    const sql = readFileSync(join(dir, `${e.tag}.sql`), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) if (statement.trim()) await client.query(statement);
    await client.query('INSERT INTO drizzle."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)', [createHash("sha256").update(sql).digest("hex"), e.when]);
    applied++;
  }
  await client.query("COMMIT");
  console.log(applied ? `Applied ${applied} migration(s).` : "Database is up to date.");
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  throw err;
} finally {
  await client.end();
}
