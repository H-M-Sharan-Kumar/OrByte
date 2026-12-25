import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { faculty, passwordResets, rateLimits, webSessions } from "@/db/schema";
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

async function startSession(facultyId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(webSessions).values({ tokenHash: sha256(token), facultyId, expiresAt });
  await db.delete(webSessions).where(lt(webSessions.expiresAt, new Date()));
  return { token, expiresAt };
}

export async function login(email: string, password: string, clientKey: string) {
  await rateLimit(`login:${clientKey}`, 10, 15 * 60);
  await rateLimit(`login:${email.toLowerCase()}`, 10, 15 * 60);
  const user = await db.query.faculty.findFirst({ where: eq(faculty.email, email.toLowerCase().trim()) });
  // Hash even when the account is missing, so response time does not reveal which emails exist.
  const ok = await verifyPassword(password, user?.passwordHash ?? "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==");
  if (!user || !ok || !user.active) throw new AppError(401, "bad_credentials", "Email or password is incorrect.");
  return startSession(user.id);
}

const RESET_MINUTES = 15;
const RESET_TRIES = 5;

/** Called when a registered faculty member sends PASSWORD on WhatsApp. Replaces any earlier code. */
export async function createResetCode(facultyId: string) {
  const code = String(100000 + (randomBytes(4).readUInt32BE() % 900000));
  const row = { codeHash: sha256(code), expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000), attempts: 0 };
  await db.insert(passwordResets).values({ facultyId, ...row }).onConflictDoUpdate({ target: passwordResets.facultyId, set: row });
  return { code, minutes: RESET_MINUTES };
}

/** Sets a new password from a WhatsApp reset code, then signs the account out everywhere. */
export async function resetPassword(email: string, code: string, next: string, clientKey: string) {
  await rateLimit(`reset:${clientKey}`, 10, 15 * 60);
  await rateLimit(`reset:${email.toLowerCase()}`, 10, 15 * 60);
  if (next.length < 10) throw new AppError(422, "invalid", "Use at least 10 characters for the new password.");
  const wrong = new AppError(401, "bad_code", "That code is wrong or has expired. Send PASSWORD on WhatsApp for a new one.");
  const user = await db.query.faculty.findFirst({ where: eq(faculty.email, email.toLowerCase().trim()) });
  if (!user || !user.active) throw wrong;
  const reset = await db.query.passwordResets.findFirst({ where: eq(passwordResets.facultyId, user.id) });
  if (!reset || reset.expiresAt < new Date() || reset.attempts >= RESET_TRIES) throw wrong;
  if (!safeEqual(sha256(code.trim()), reset.codeHash)) {
    await db.update(passwordResets).set({ attempts: sql`${passwordResets.attempts} + 1` }).where(eq(passwordResets.facultyId, user.id));
    throw wrong;
  }
  await db.transaction(async (tx) => {
    await tx.update(faculty).set({ passwordHash: await hashPassword(next) }).where(eq(faculty.id, user.id));
    await tx.delete(passwordResets).where(eq(passwordResets.facultyId, user.id));
    await tx.delete(webSessions).where(eq(webSessions.facultyId, user.id));
  });
}

/** Self sign-up, only with the invite code the administrator sets in ORBYTE_INVITE_CODE. */
export async function signup(input: { name: string; email: string; password: string; whatsapp?: string; invite: string }, clientKey: string) {
  await rateLimit(`signup:${clientKey}`, 5, 60 * 60);
  const invite = process.env.ORBYTE_INVITE_CODE;
  if (!invite) throw new AppError(403, "signup_closed", "Sign-up is turned off. Ask your OrByte administrator to create your account.");
  if (!safeEqual(input.invite.trim(), invite)) throw new AppError(403, "bad_invite", "That invite code is not right. Ask your OrByte administrator for it.");
  const name = input.name.trim();
  const email = input.email.toLowerCase().trim();
  const whatsapp = input.whatsapp?.replace(/\D/g, "") || null;
  if (name.length < 2) throw new AppError(422, "invalid", "Enter your full name.");
  if (input.password.length < 10) throw new AppError(422, "invalid", "Use at least 10 characters for the password.");
  if (whatsapp && (whatsapp.length < 11 || whatsapp.length > 15)) throw new AppError(422, "invalid", "Enter the WhatsApp number with its country code, for example 919876543210.");
  const taken = await db.query.faculty.findFirst({ where: eq(faculty.email, email) });
  if (taken) throw new AppError(409, "taken", "An account with this email already exists. Sign in, or use Forgot password.");
  if (whatsapp && await db.query.faculty.findFirst({ where: eq(faculty.whatsappNumber, whatsapp) })) {
    throw new AppError(409, "taken", "This WhatsApp number is already linked to another account.");
  }
  const [me] = await db.insert(faculty).values({ name, email, passwordHash: await hashPassword(input.password), whatsappNumber: whatsapp }).returning({ id: faculty.id });
  return startSession(me.id);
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
