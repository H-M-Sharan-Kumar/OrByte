/** Synthetic test data only (USNs like 1TS26XX001). Never used outside tests. */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { faculty } from "@/db/schema";
import type { Actor } from "@/server/core";
import { hashPassword } from "@/server/auth";
import { assignSubject, commitRoster, createSection, createSubject, createYear } from "@/server/setup";

export async function resetDb() {
  const { rows } = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public'`);
  await db.execute(sql.raw(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`));
}

export async function world(opts: { students?: number; prefix?: string; whatsapp?: string } = {}) {
  await resetDb();
  const [me] = await db.insert(faculty).values({
    name: "Test Faculty", email: "faculty@test.local", passwordHash: await hashPassword("correct horse battery"), whatsappNumber: opts.whatsapp ?? "919900000001",
  }).returning();
  const actor: Actor = { facultyId: me.id, source: "website" };
  await createYear(actor, "2026-27", true);
  const a = await createSection(actor, "A");
  const b = await createSection(actor, "B");
  const subj = await createSubject(actor, "TST101", "Test Subject");
  const ssA = await assignSubject(actor, a.id, subj.id);
  const ssB = await assignSubject(actor, b.id, subj.id);
  const n = opts.students ?? 5;
  const prefix = opts.prefix ?? "1TS26XX";
  await commitRoster(actor, a.id, Array.from({ length: n }, (_, i) => ({ usn: `${prefix}${String(i + 1).padStart(3, "0")}`, name: `Student A${i + 1}` })));
  await commitRoster(actor, b.id, Array.from({ length: 3 }, (_, i) => ({ usn: `1TS26YY${String(i + 1).padStart(3, "0")}`, name: `Student B${i + 1}` })));
  return { me, actor, sectionA: a, sectionB: b, subject: subj, ssA, ssB };
}
