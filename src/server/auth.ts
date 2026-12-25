import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { faculty, rateLimits, webSessions } from "@/db/schema";
import { AppError } from "./core";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const SESSION_DAYS = 7;
export const SESSION_COOKIE = "orbyte_session";

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scryptAsync(password, Buffer.from(salt, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Fixed-window limiter stored in Postgres so it holds across server instances. Throws 429 past the limit. */
export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  const [row] = await db.insert(rateLimits)
    .values({ key, count: 1, resetAt: new Date(Date.now() + windowSeconds * 1000) })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.resetAt} < now() then 1 else ${rateLimits.count} + 1 end`,
        resetAt: sql`case when ${rateLimits.resetAt} < now() then now() + make_interval(secs => ${windowSeconds}) else ${rateLimits.resetAt} end`,
      },
    })
    .returning();
  if (row.count > limit) throw new AppError(429, "rate_limited", "Too many attempts. Please wait a few minutes and try again.");
}

export async function login(email: string, password: string, clientKey: string) {
  await rateLimit(`login:${clientKey}`, 10, 15 * 60);
  await rateLimit(`login:${email.toLowerCase()}`, 10, 15 * 60);
  const user = await db.query.faculty.findFirst({ where: eq(faculty.email, email.toLowerCase().trim()) });
  // Hash even when the account is missing, so response time does not reveal which emails exist.
  const ok = await verifyPassword(password, user?.passwordHash ?? "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==");
  if (!user || !ok || !user.active) throw new AppError(401, "bad_credentials", "Email or password is incorrect.");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(webSessions).values({ tokenHash: sha256(token), facultyId: user.id, expiresAt });
  await db.delete(webSessions).where(lt(webSessions.expiresAt, new Date()));
  return { token, expiresAt };
}

export async function facultyForToken(token: string | undefined) {
  if (!token) return null;
  const [row] = await db.select({ id: faculty.id, name: faculty.name, email: faculty.email, whatsappNumber: faculty.whatsappNumber })
    .from(webSessions)
    .innerJoin(faculty, eq(faculty.id, webSessions.facultyId))
    .where(and(eq(webSessions.tokenHash, sha256(token)), gt(webSessions.expiresAt, new Date()), eq(faculty.active, true)));
  return row ?? null;
}

export const logout = (token: string) => db.delete(webSessions).where(eq(webSessions.tokenHash, sha256(token)));

export async function changePassword(facultyId: string, current: string, next: string) {
  const user = await db.query.faculty.findFirst({ where: eq(faculty.id, facultyId) });
  if (!user || !(await verifyPassword(current, user.passwordHash))) throw new AppError(401, "bad_credentials", "Current password is incorrect.");
  if (next.length < 10) throw new AppError(422, "invalid", "Use at least 10 characters for the new password.");
  await db.update(faculty).set({ passwordHash: await hashPassword(next) }).where(eq(faculty.id, facultyId));
  await db.delete(webSessions).where(eq(webSessions.facultyId, facultyId)); // sign out everywhere
}
