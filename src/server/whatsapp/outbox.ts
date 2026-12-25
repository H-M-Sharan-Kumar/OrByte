import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { type OutboundMessage, waOutbox } from "@/db/schema";

export async function enqueue(facultyId: string, to: string, message: OutboundMessage, reportId?: string, tx: Tx | typeof db = db) {
  await tx.insert(waOutbox).values({ facultyId, to, message, reportId: reportId ?? null });
}

const LEASE_SECONDS = 120;
const MAX_ATTEMPTS = 6;

/**
 * Hands n8n the next messages to send, in order, each with a short lease.
 * A message whose lease ran out (n8n stopped mid-send) becomes claimable again.
 */
export async function claimOutbox(limit = 20) {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(waOutbox)
      .where(and(inArray(waOutbox.status, ["pending", "sending"]), lte(waOutbox.nextAttemptAt, new Date())))
      .orderBy(asc(waOutbox.seq)).limit(limit).for("update", { skipLocked: true });
    if (!rows.length) return [];
    await tx.update(waOutbox).set({
      status: "sending", attempts: sql`${waOutbox.attempts} + 1`, nextAttemptAt: new Date(Date.now() + LEASE_SECONDS * 1000),
    }).where(inArray(waOutbox.id, rows.map((r) => r.id)));
    return rows.map((r) => ({ id: r.id, to: r.to, message: r.message, reportId: r.reportId, attempt: r.attempts + 1 }));
  });
}

/** n8n reports each send. Failures retry with backoff, then stop as failed. */
export async function ackOutbox(id: string, result: { ok: true; waMessageId?: string } | { ok: false; error: string }) {
  const row = await db.query.waOutbox.findFirst({ where: eq(waOutbox.id, id) });
  if (!row) return { found: false };
  if (result.ok) {
    await db.update(waOutbox).set({ status: "sent", waMessageId: result.waMessageId ?? null, error: null }).where(eq(waOutbox.id, id));
  } else {
    const giveUp = row.attempts >= MAX_ATTEMPTS;
    await db.update(waOutbox).set({
      status: giveUp ? "failed" : "pending",
      error: result.error.slice(0, 500),
      nextAttemptAt: new Date(Date.now() + Math.min(2 ** row.attempts * 15, 900) * 1000),
    }).where(eq(waOutbox.id, id));
  }
  return { found: true };
}
