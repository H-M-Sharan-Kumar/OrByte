import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import type { TestProject } from "vitest/node";

/** One throwaway PostgreSQL server for the whole test run. */
export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), "orbyte-test-"));
  const port = 5600 + Math.floor(Math.random() * 300);
  const server = new EmbeddedPostgres({
    databaseDir: dir, user: "test", password: "test", port, persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase("orbyte_test");
  const url = `postgres://test:test@localhost:${port}/orbyte_test`;
  const pool = new pg.Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  await pool.end();
  project.provide("databaseUrl", url);
  return async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext { databaseUrl: string }
}
