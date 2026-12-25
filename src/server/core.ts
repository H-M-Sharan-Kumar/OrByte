import { createHash } from "node:crypto";
import type { Db, Tx } from "@/db";
import { auditEvents, type Source } from "@/db/schema";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const badRequest = (message: string, details?: unknown) => new AppError(422, "invalid", message, details);
export const notFound = (what: string) => new AppError(404, "not_found", `${what} was not found.`);
export const conflict = (code: string, message: string) => new AppError(409, code, message);

export type Actor = { facultyId: string; source: Source };

const TIMEZONE = process.env.APP_TIMEZONE || "Asia/Kolkata";
/** Today's date (YYYY-MM-DD) where the institution is, regardless of the server's own clock zone. */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
export const formatDate = (iso: string) => iso.split("-").reverse().join("-");
export const formatTime = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, dateStyle: "medium", timeStyle: "short" }).format(d);

export const isDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
};

export const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000);

/** Rounded to one decimal; null (shown as "not available") when there is nothing to divide by. */
export const percent = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

type AuditInput = {
  action: string; entityType: string; entityId: string; studentId?: string; before?: unknown; after?: unknown; operationId?: string;
};
export async function audit(tx: Tx | Db, actor: Actor, events: AuditInput | AuditInput[]) {
  const rows = [events].flat().map((e) => ({ ...e, facultyId: actor.facultyId, source: actor.source }));
  if (rows.length) await tx.insert(auditEvents).values(rows);
}

const pgCode = (e: unknown) => ((e as { cause?: { code?: string } })?.cause ?? (e as { code?: string }))?.code;
export const isUniqueViolation = (e: unknown) => pgCode(e) === "23505";
export const isForeignKeyViolation = (e: unknown) => pgCode(e) === "23503";
