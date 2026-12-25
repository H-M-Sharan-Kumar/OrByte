import { z, ZodError } from "zod";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { classSheet, listSessions, previewAttendance, setClassStatus } from "./attendance";
import { changePassword, facultyForToken, login, logout, rateLimit, resetPassword, safeEqual, SESSION_COOKIE, signup } from "./auth";
import { type Actor, AppError, badRequest, isDate, today } from "./core";
import { assessmentSheet, createAssessment, listAssessments, previewMarks, updateAssessment } from "./marks";
import { getImage, saveImage } from "./media";
import { cancelOperation, confirmOperation } from "./operations";
import { createReport, generateNow, recentReports, reportFile, reportRequestSchema, runNextReport } from "./reports";
import {
  assignSubject, commitRoster, createSection, createSubject, createYear, getSetup, parseRosterFile, parseRosterText, previewRoster,
  renameSection, setCurrentYear, setSectionRange, updateStudent,
} from "./setup";
import { listStudents, studentProfile } from "./students";
import {
  addHoliday, createDraft, daySchedule, discardDraft, importTimetable, listHolidays, listTimetables, previewTimetableImport, publishDraft,
  removeHoliday, reviseTimetable, saveDraftEntries, timetableDetail, verifyEntry, weekTimetable,
} from "./timetable";
import { readAttendanceSheet, readingToTokens, visionConfigured } from "./vision";
import { ackOutbox, claimOutbox } from "./whatsapp/outbox";
import { attachMedia, processEvent, sweep } from "./whatsapp/process";
import { ingestWebhook } from "./whatsapp/webhook";
import { integrationErrors } from "@/db/schema";
import type { ReportRequest } from "@/db/schema";

type Me = NonNullable<Awaited<ReturnType<typeof facultyForToken>>>;
type Ctx = { req: Request; params: Record<string, string>; url: URL; me: Me; actor: Actor };
type Route = { method: string; path: string; auth: "faculty" | "service" | "public"; run: (c: Ctx) => Promise<unknown> };

const uuid = z.uuid();
const json = async <T>(req: Request, schema: z.ZodType<T>): Promise<T> => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("The request body must be JSON.");
  }
  return schema.parse(body);
};
const id = (c: Ctx, name = "id") => uuid.parse(c.params[name]);
const q = (c: Ctx, name: string) => c.url.searchParams.get(name) ?? undefined;
const qDate = (c: Ctx, name: string) => { const v = q(c, name); if (v && !isDate(v)) throw badRequest(`${name} must be a date.`); return v; };

const attendanceBody = z.object({
  sectionSubjectId: uuid, date: z.string(), slot: z.string().max(20).optional(),
  present: z.array(z.string().max(30)).max(500).default([]), absent: z.array(z.string().max(30)).max(500).default([]),
  unlisted: z.enum(["ask", "present", "absent", "leave"]).default("ask"),
  mediaId: uuid.optional(), unclear: z.array(z.object({ token: z.string().max(30), note: z.string().max(200) })).max(500).optional(),
  timetableEntryId: uuid.optional(),
});
const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const entryBody = z.object({
  day: z.number().int(), start: hhmm, end: hhmm, label: z.string().max(120), kind: z.enum(["class", "lab_rotation", "activity"]),
  options: z.array(z.object({ subjectCode: z.string().max(20), group: z.string().max(10).optional(), staff: z.string().max(200).optional() })).max(10).default([]),
  staff: z.string().max(200).nullish(), room: z.string().max(120).nullish(), needsReview: z.boolean().optional(), reviewNote: z.string().max(500).nullish(),
});

function xlsx(filename: string, file: Buffer) {
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

async function readUpload(req: Request) {
  const form = await req.formData().catch(() => { throw badRequest("Send the file as a form upload."); });
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file to upload.");
  return { form, file, data: Buffer.from(await file.arrayBuffer()) };
}

const routes: Route[] = [
  // ----- session -----
  { method: "POST", path: "auth/login", auth: "public", run: async (c) => {
    const b = await json(c.req, z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }));
    const ip = c.req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    const s = await login(b.email, b.password, ip);
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "Content-Type": "application/json", "Set-Cookie": cookie(s.token, s.expiresAt) },
    });
  } },
  { method: "POST", path: "auth/reset", auth: "public", run: async (c) => {
    const b = await json(c.req, z.object({ email: z.string().email().max(200), code: z.string().regex(/^\s*\d{6}\s*$/, "Enter the 6-digit code."), password: z.string().max(200) }));
    await resetPassword(b.email, b.code, b.password, c.req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local");
    return { ok: true };
  } },
  { method: "POST", path: "auth/signup", auth: "public", run: async (c) => {
    const b = await json(c.req, z.object({
      name: z.string().max(120), email: z.string().email().max(200), password: z.string().max(200),
      whatsapp: z.string().max(25).optional(), invite: z.string().max(200),
    }));
    const s = await signup(b, c.req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local");
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "Content-Type": "application/json", "Set-Cookie": cookie(s.token, s.expiresAt) },
    });
  } },
  { method: "POST", path: "auth/logout", auth: "faculty", run: async (c) => {
    const token = readCookie(c.req);
    if (token) await logout(token);
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json", "Set-Cookie": cookie("", new Date(0)) } });
  } },
  { method: "GET", path: "auth/me", auth: "faculty", run: async (c) => c.me },
  { method: "POST", path: "auth/password", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ current: z.string().max(200), next: z.string().max(200) }));
    await rateLimit(`password:${c.me.id}`, 10, 900);
    await changePassword(c.me.id, b.current, b.next);
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json", "Set-Cookie": cookie("", new Date(0)) } });
  } },

  // ----- academic setup -----
  { method: "GET", path: "setup", auth: "faculty", run: () => getSetup() },
  { method: "POST", path: "setup/years", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ label: z.string(), makeCurrent: z.boolean().default(true) }));
    return createYear(c.actor, b.label, b.makeCurrent);
  } },
  { method: "POST", path: "setup/years/:id/current", auth: "faculty", run: (c) => setCurrentYear(c.actor, id(c)) },
  { method: "POST", path: "setup/sections", auth: "faculty", run: async (c) => createSection(c.actor, (await json(c.req, z.object({ name: z.string() }))).name) },
  { method: "PATCH", path: "setup/sections/:id/range", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ usnFrom: z.number().int().min(1).max(999).nullable(), usnTo: z.number().int().min(1).max(999).nullable() }));
    return setSectionRange(c.actor, id(c), b.usnFrom, b.usnTo);
  } },
  { method: "PATCH", path: "setup/sections/:id", auth: "faculty", run: async (c) => renameSection(c.actor, id(c), (await json(c.req, z.object({ name: z.string() }))).name) },
  { method: "POST", path: "setup/subjects", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ code: z.string(), name: z.string() }));
    return createSubject(c.actor, b.code, b.name);
  } },
  { method: "POST", path: "setup/assignments", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ sectionId: uuid, subjectId: uuid }));
    return assignSubject(c.actor, b.sectionId, b.subjectId);
  } },
  { method: "POST", path: "setup/roster/:id/parse", auth: "faculty", run: async (c) => {
    const type = c.req.headers.get("content-type") ?? "";
    const rows = type.startsWith("multipart/")
      ? await (async () => { const u = await readUpload(c.req); if (u.data.length > 5 * 1048576) throw badRequest("The file is larger than 5 MB."); return parseRosterFile(u.data, u.file.name); })()
      : parseRosterText((await json(c.req, z.object({ text: z.string().max(200_000) }))).text);
    return { rows, preview: await previewRoster(id(c), rows) };
  } },
  { method: "POST", path: "setup/roster/:id/commit", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ rows: z.array(z.object({ usn: z.string().max(40), name: z.string().max(200) })).max(1000) }));
    return commitRoster(c.actor, id(c), b.rows);
  } },

  // ----- students -----
  { method: "GET", path: "students", auth: "faculty", run: (c) => listStudents({ sectionId: q(c, "sectionId") && uuid.parse(q(c, "sectionId")), q: q(c, "q")?.slice(0, 60), includeInactive: q(c, "inactive") === "1" }) },
  { method: "GET", path: "students/:id", auth: "faculty", run: (c) => studentProfile(id(c)) },
  { method: "PATCH", path: "students/:id", auth: "faculty", run: async (c) => updateStudent(c.actor, id(c), await json(c.req, z.object({ name: z.string().max(120).optional(), active: z.boolean().optional() }))) },

  // ----- attendance -----
  { method: "POST", path: "attendance/preview", auth: "faculty", run: async (c) => {
    const b = await json(c.req, attendanceBody);
    return previewAttendance(b.mediaId ? { ...c.actor, source: "website_image" } : c.actor, b);
  } },
  { method: "POST", path: "attendance/image", auth: "faculty", run: async (c) => {
    const u = await readUpload(c.req);
    const media = await saveImage(c.me.id, u.data);
    const result = await readAttendanceSheet(u.data, media.mime);
    if (!result.ok) return { mediaId: media.id, reading: null, message: result.message, configured: visionConfigured() };
    return { mediaId: media.id, reading: result.reading, tokens: readingToTokens(result.reading), model: result.model };
  } },
  { method: "GET", path: "attendance/sessions", auth: "faculty", run: (c) => listSessions({
    sectionId: q(c, "sectionId") && uuid.parse(q(c, "sectionId")), sectionSubjectId: q(c, "sectionSubjectId") && uuid.parse(q(c, "sectionSubjectId")),
    from: qDate(c, "from"), to: qDate(c, "to"),
  }) },
  { method: "GET", path: "attendance/class", auth: "faculty", run: (c) => classSheet({ sectionSubjectId: uuid.parse(q(c, "sectionSubjectId")), date: q(c, "date") ?? "", slot: q(c, "slot") }) },
  { method: "POST", path: "attendance/status", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({
      sectionSubjectId: uuid, date: z.string(), slot: z.string().max(20).optional(), timetableEntryId: uuid.optional(),
      status: z.enum(["conducted", "cancelled", "rescheduled"]), rescheduledTo: z.string().max(30).optional(),
    }));
    return setClassStatus(c.actor, b, b.status);
  } },

  // ----- timetable (shared by the website and WhatsApp) -----
  { method: "GET", path: "timetable/day", auth: "faculty", run: (c) => daySchedule(qDate(c, "date") ?? today(), q(c, "sectionId") && uuid.parse(q(c, "sectionId"))) },
  { method: "GET", path: "timetable/week", auth: "faculty", run: (c) => weekTimetable({
    date: qDate(c, "date"), sectionId: q(c, "sectionId") && uuid.parse(q(c, "sectionId")), subjectCode: q(c, "subject")?.slice(0, 20), staff: q(c, "staff")?.slice(0, 120),
  }) },
  { method: "GET", path: "timetable/versions", auth: "faculty", run: () => listTimetables() },
  { method: "GET", path: "timetable/versions/:id", auth: "faculty", run: (c) => timetableDetail(id(c)) },
  { method: "PATCH", path: "timetable/versions/:id", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ entries: z.array(entryBody).max(200), room: z.string().max(200).nullish(), semester: z.string().max(20).optional() }));
    return saveDraftEntries(c.actor, id(c), b.entries, { room: b.room, semester: b.semester });
  } },
  { method: "POST", path: "timetable/versions/:id/revise", auth: "faculty", run: (c) => reviseTimetable(c.actor, id(c)) },
  { method: "POST", path: "timetable/versions/:id/publish", auth: "faculty", run: async (c) => publishDraft(c.actor, id(c), (await json(c.req, z.object({ effectiveFrom: z.string() }))).effectiveFrom) },
  { method: "POST", path: "timetable/versions/:id/discard", auth: "faculty", run: (c) => discardDraft(c.actor, id(c)) },
  { method: "POST", path: "timetable/drafts", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ sectionId: uuid, semester: z.string().max(20), room: z.string().max(200).nullish() }));
    return createDraft(c.actor, b.sectionId, b.semester, b.room);
  } },
  { method: "POST", path: "timetable/entries/:id/verify", auth: "faculty", run: (c) => verifyEntry(c.actor, id(c)) },
  { method: "POST", path: "timetable/import/preview", auth: "faculty", run: async (c) => previewTimetableImport((await json(c.req, z.object({ text: z.string().max(300_000) }))).text) },
  { method: "POST", path: "timetable/import", auth: "faculty", run: async (c) => {
    const b = await json(c.req, z.object({ text: z.string().max(300_000), hash: z.string().max(100) }));
    return importTimetable(c.actor, b.text, b.hash);
  } },
  { method: "GET", path: "holidays", auth: "faculty", run: (c) => listHolidays(qDate(c, "from")) },
  { method: "POST", path: "holidays", auth: "faculty", run: async (c) => addHoliday(c.actor, await json(c.req, z.object({ date: z.string(), sectionId: uuid.nullish(), label: z.string().max(100) }))) },
  { method: "POST", path: "holidays/:id/remove", auth: "faculty", run: (c) => removeHoliday(c.actor, id(c)) },
  { method: "POST", path: "operations/:id/confirm", auth: "faculty", run: (c) => confirmOperation(c.actor, id(c)) },
  { method: "POST", path: "operations/:id/cancel", auth: "faculty", run: (c) => cancelOperation(c.actor, id(c)) },
  { method: "GET", path: "media/:id", auth: "faculty", run: async (c) => {
    const m = await getImage(id(c), c.me.id);
    return new Response(new Uint8Array(m.data), { headers: { "Content-Type": m.mime, "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'" } });
  } },

  // ----- marks -----
  { method: "GET", path: "marks/assessments", auth: "faculty", run: (c) => listAssessments({ sectionId: q(c, "sectionId") && uuid.parse(q(c, "sectionId")), sectionSubjectId: q(c, "sectionSubjectId") && uuid.parse(q(c, "sectionSubjectId")) }) },
  { method: "POST", path: "marks/assessments", auth: "faculty", run: async (c) => createAssessment(c.actor, await json(c.req, z.object({
    sectionSubjectId: uuid, category: z.string(), name: z.string().max(60).optional(), maxMarks: z.number(), date: z.string().nullable().optional(),
  }))) },
  { method: "GET", path: "marks/assessments/:id", auth: "faculty", run: (c) => assessmentSheet(id(c)) },
  { method: "PATCH", path: "marks/assessments/:id", auth: "faculty", run: async (c) => updateAssessment(c.actor, id(c), await json(c.req, z.object({
    maxMarks: z.number().optional(), date: z.string().nullable().optional(), name: z.string().max(60).optional(),
  }))) },
  { method: "POST", path: "marks/preview", auth: "faculty", run: async (c) => previewMarks(c.actor, await json(c.req, z.object({
    assessmentId: uuid, text: z.string().max(50_000).optional(), rows: z.array(z.object({ token: z.string().max(30), score: z.string().max(20) })).max(1000).optional(),
  }))) },

  // ----- reports -----
  { method: "GET", path: "reports", auth: "faculty", run: (c) => recentReports(c.me.id) },
  { method: "POST", path: "reports", auth: "faculty", run: async (c) => {
    const req = (await json(c.req, reportRequestSchema)) as ReportRequest;
    await rateLimit(`report:${c.me.id}`, 30, 600);
    const job = await createReport(c.actor, req);
    const done = await generateNow(job.id);
    return { id: done.id, filename: done.filename };
  } },
  { method: "GET", path: "reports/:id/file", auth: "faculty", run: async (c) => { const f = await reportFile(id(c), c.me.id); return xlsx(f.filename, f.file); } },

  // ----- n8n service endpoints -----
  { method: "GET", path: "service/whatsapp/verify", auth: "service", run: async (c) => {
    const token = process.env.WHATSAPP_VERIFY_TOKEN;
    if (q(c, "hub.mode") === "subscribe" && token && safeEqual(q(c, "hub.verify_token") ?? "", token)) {
      return new Response(q(c, "hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
    }
    throw new AppError(403, "forbidden", "Verification failed.");
  } },
  { method: "POST", path: "service/whatsapp/webhook", auth: "service", run: async (c) => {
    // n8n forwards Meta's exact body (base64, so no bytes change in transit) and the signature header.
    const b = await json(c.req, z.object({ body: z.string().max(5_000_000), signature: z.string().max(200).nullable() }));
    return ingestWebhook(Buffer.from(b.body, "base64"), b.signature);
  } },
  { method: "POST", path: "service/events/:id/media", auth: "service", run: async (c) => {
    const data = Buffer.from(await c.req.arrayBuffer());
    return attachMedia(id(c), data);
  } },
  { method: "POST", path: "service/events/:id/process", auth: "service", run: (c) => processEvent(id(c)) },
  { method: "POST", path: "service/outbox/claim", auth: "service", run: async () => ({ messages: await claimOutbox() }) },
  { method: "POST", path: "service/outbox/:id/ack", auth: "service", run: async (c) => ackOutbox(id(c), await json(c.req, z.union([
    z.object({ ok: z.literal(true), waMessageId: z.string().max(200).optional() }), z.object({ ok: z.literal(false), error: z.string().max(2000) }),
  ]))) },
  { method: "POST", path: "service/reports/run", auth: "service", run: async () => ({ job: await runNextReport() }) },
  { method: "GET", path: "service/reports/:id/file", auth: "service", run: async (c) => { const f = await reportFile(id(c)); return xlsx(f.filename, f.file); } },
  { method: "POST", path: "service/sweep", auth: "service", run: () => sweep() },
  { method: "POST", path: "service/errors", auth: "service", run: async (c) => {
    const b = await json(c.req, z.object({ workflow: z.string().max(200), message: z.string().max(2000) }));
    await db.insert(integrationErrors).values({ origin: `n8n:${b.workflow}`, message: b.message });
    return { ok: true };
  } },
  { method: "GET", path: "health", auth: "public", run: async () => { await db.execute(sql`select 1`); return { ok: true }; } },
];

// ---------- dispatch ----------

const secure = () => process.env.NODE_ENV === "production" && !process.env.INSECURE_COOKIES;
const cookie = (token: string, expires: Date) =>
  `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}${secure() ? "; Secure" : ""}`;
export const readCookie = (req: Request) =>
  req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1) || undefined;

function match(pattern: string, path: string) {
  const a = pattern.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

/** Cross-site form posts can't forge a cookie-authenticated change: mutating requests must come from our own origin. */
function sameOrigin(req: Request, url: URL) {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  const allowed = new Set([url.origin, process.env.APP_URL?.replace(/\/$/, "")].filter(Boolean));
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  if (host) allowed.add(`${proto}://${host}`);
  return allowed.has(origin);
}

export async function dispatch(req: Request, path: string[]) {
  const url = new URL(req.url);
  const joined = path.join("/");
  const candidates = routes.filter((r) => match(r.path, joined));
  const route = candidates.find((r) => r.method === req.method);
  try {
    if (!route) throw new AppError(candidates.length ? 405 : 404, "not_found", candidates.length ? "Method not allowed." : "Not found.");
    const params = match(route.path, joined)!;
    let me = null as Me | null;
    if (route.auth === "service") {
      const expected = process.env.ORBYTE_SERVICE_TOKEN;
      const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      if (!expected || expected.length < 32 || !safeEqual(given, expected)) throw new AppError(401, "unauthorized", "Unauthorized.");
    } else if (route.auth === "faculty") {
      me = await facultyForToken(readCookie(req));
      if (!me) throw new AppError(401, "unauthorized", "Please sign in again.");
    }
    if (route.auth !== "service" && req.method !== "GET" && !sameOrigin(req, url)) throw new AppError(403, "forbidden", "Request blocked.");
    const result = await route.run({ req, params, url, me: me!, actor: { facultyId: me?.id ?? "", source: "website" } });
    if (result instanceof Response) return result;
    return Response.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: { code: e.code, message: e.message, details: e.details } }, { status: e.status });
    if (e instanceof ZodError) return Response.json({ error: { code: "invalid", message: e.issues[0]?.message ?? "Invalid request.", details: e.issues } }, { status: 422 });
    console.error("api error", req.method, joined, e);
    return Response.json({ error: { code: "server_error", message: "Something went wrong on the server. Nothing was saved." } }, { status: 500 });
  }
}
