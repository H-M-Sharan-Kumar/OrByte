/** Local development database: a real PostgreSQL server kept in .data/pg. Not for production. */
import { existsSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

const port = Number(process.env.LOCAL_DB_PORT ?? 5433);
const password = process.env.LOCAL_DB_PASSWORD ?? "orbyte-local";
const dir = ".data/pg";
const fresh = !existsSync(dir);
const pg = new EmbeddedPostgres({
  databaseDir: dir, user: "orbyte", password, port, persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"], // Windows would otherwise default to WIN1252
});

if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase("orbyte");
console.log(`Local PostgreSQL running. DATABASE_URL=postgres://orbyte:${password}@localhost:${port}/orbyte`);
console.log("Press Ctrl+C to stop.");

const stop = async () => { await pg.stop(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
