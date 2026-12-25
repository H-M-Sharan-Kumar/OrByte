import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globals = globalThis as { orbytePool?: pg.Pool };

function connect(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  globals.orbytePool ??= new pg.Pool({ connectionString: url, max: 10 });
  return drizzle(globals.orbytePool, { schema, casing: "snake_case" });
}

let instance: Db | undefined;
/** Connects on first use, so `next build` does not need a database. */
export const db = new Proxy({} as Db, {
  get(_, key) {
    instance ??= connect();
    const value = Reflect.get(instance, key);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export const closeDb = () => globals.orbytePool?.end();
