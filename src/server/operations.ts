import { and, eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { operations } from "@/db/schema";
import { commitAttendance } from "./attendance";
import { type Actor, conflict, notFound } from "./core";
import { commitMarks } from "./marks";

export type CommitResult = Awaited<ReturnType<typeof commitAttendance>> | Awaited<ReturnType<typeof commitMarks>>;

/**
 * Saves a previewed change. Idempotent: confirming twice returns the first result.
 * Revalidates against the database inside one transaction, so a stale or expired preview saves nothing.
 */
export async function confirmOperation(actor: Actor, operationId: string): Promise<CommitResult> {
  return db.transaction(async (tx) => {
    const [op] = await tx.select().from(operations)
      .where(and(eq(operations.id, operationId), eq(operations.facultyId, actor.facultyId))).for("update");
    if (!op) throw notFound("Preview");
    if (op.status === "confirmed") return op.result as CommitResult;
    if (op.status === "cancelled") throw conflict("cancelled", "This preview was cancelled. Nothing was saved.");
    if (op.expiresAt < new Date()) throw conflict("expired", "This preview has expired. Nothing was saved; please start again.");
    const result = op.kind === "attendance" ? await commitAttendance(tx, actor, op) : await commitMarks(tx, actor, op);
    await tx.update(operations).set({ status: "confirmed", result }).where(eq(operations.id, op.id));
    return result;
  });
}

export async function cancelOperation(actor: Actor, operationId: string) {
  const [row] = await db.update(operations).set({ status: "cancelled" })
    .where(and(eq(operations.id, operationId), eq(operations.facultyId, actor.facultyId), eq(operations.status, "pending")))
    .returning({ id: operations.id });
  return { cancelled: !!row };
}

/** Housekeeping: pending previews past their expiry become cancelled. */
export const expireOperations = () =>
  db.update(operations).set({ status: "cancelled" }).where(and(eq(operations.status, "pending"), lt(operations.expiresAt, new Date())));
