import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { faculty, reportJobs, waConversations, waEvents } from "@/db/schema";
import { AppError, minutesFromNow, notFound } from "../core";
import { saveImage } from "../media";
import { expireOperations } from "../operations";
import { type Data, respond } from "./engine";
import { enqueue } from "./outbox";
import { pendingEvents } from "./webhook";

const SESSION_MINUTES = Number(process.env.WA_SESSION_MINUTES || 30);
const MAX_ATTEMPTS = 3;

/** n8n downloads the photo from WhatsApp with its token and hands us the bytes, stored unchanged. */
export async function attachMedia(eventId: string, data: Buffer) {
  const ev = await db.query.waEvents.findFirst({ where: eq(waEvents.id, eventId) });
  if (!ev || ev.type !== "image") throw notFound("Image event");
  if (ev.mediaId) return { eventId, mediaId: ev.mediaId, duplicate: true };
  try {
    const media = await saveImage(ev.facultyId, data);
    await db.update(waEvents).set({ mediaId: media.id }).where(eq(waEvents.id, eventId));
    return { eventId, mediaId: media.id, duplicate: false };
  } catch (e) {
    if (e instanceof AppError && e.status === 422) {
      // A bad file still gets an answer, once.
      await db.update(waEvents).set({ status: "done" }).where(eq(waEvents.id, eventId));
      const me = (await db.query.faculty.findFirst({ where: eq(faculty.id, ev.facultyId) }))!;
      await enqueue(me.id, me.whatsappNumber!, { kind: "text", text: `${e.message} Nothing was saved.` });
    }
    throw e;
  }
}

/**
 * Runs one inbound message through the conversation. Safe to call twice: an event is claimed once,
 * and messages from one faculty are handled one at a time, in order.
 */
export async function processEvent(eventId: string) {
  const [ev] = await db.update(waEvents)
    .set({ status: "processing", attempts: sql`${waEvents.attempts} + 1`, lockedAt: new Date() })
    .where(and(
      eq(waEvents.id, eventId), lt(waEvents.attempts, MAX_ATTEMPTS),
      or(inArray(waEvents.status, ["received", "failed"]), and(eq(waEvents.status, "processing"), lt(waEvents.lockedAt, sql`now() - interval '2 minutes'`))),
    ))
    .returning();
  if (!ev) return { processed: false as const };
  if (ev.type === "image" && !ev.mediaId) {
    await db.update(waEvents).set({ status: "received", attempts: sql`${waEvents.attempts} - 1` }).where(eq(waEvents.id, ev.id));
    return { processed: false as const, needsMedia: true };
  }
  const me = (await db.query.faculty.findFirst({ where: eq(faculty.id, ev.facultyId) }))!;
  try {
    const out = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wa:${me.id}`}))`);
      const conv = await tx.query.waConversations.findFirst({ where: eq(waConversations.facultyId, me.id) });
      const expired = conv && conv.expiresAt < new Date() && conv.step !== "started";
      const state = conv && !expired ? { step: conv.step, data: conv.data as Data } : { step: "started", data: { last: (conv?.data as Data | undefined)?.last } };
      const input = ev.type === "unsupported"
        ? null
        : { text: ev.payload.text ?? "", replyId: ev.payload.replyId, mediaId: ev.type === "image" ? ev.mediaId! : undefined };
      let result;
      if (!input) result = { ...state, messages: [{ kind: "text" as const, text: "I can read text messages, menu replies and photos of attendance sheets. Send MENU to see the options." }] };
      else if (expired && !input.mediaId && !/^\s*section\s*[:\-]/im.test(input.text)) {
        const r = await respond(me, state, { text: "menu" });
        result = { ...r, messages: [{ kind: "text" as const, text: "Your previous conversation timed out, so anything not confirmed was not saved." }, ...r.messages] };
      } else result = await respond(me, state, input);
      await tx.insert(waConversations).values({ facultyId: me.id, step: result.step, data: result.data, expiresAt: minutesFromNow(SESSION_MINUTES) })
        .onConflictDoUpdate({ target: waConversations.facultyId, set: { step: result.step, data: result.data, expiresAt: minutesFromNow(SESSION_MINUTES) } });
      for (const m of result.messages) await enqueue(me.id, me.whatsappNumber!, m, undefined, tx);
      await tx.update(waEvents).set({ status: "done" }).where(eq(waEvents.id, ev.id));
      return result;
    });
    return { processed: true as const, reportQueued: "reportQueued" in out && !!out.reportQueued };
  } catch (e) {
    console.error("whatsapp event failed", ev.id, e instanceof Error ? e.message : e);
    await db.update(waEvents).set({ status: "failed" }).where(eq(waEvents.id, ev.id));
    if (ev.attempts >= MAX_ATTEMPTS) {
      await enqueue(me.id, me.whatsappNumber!, { kind: "text", text: "Sorry, something went wrong with your last message. Nothing was saved unless you received a \"Saved\" message. Send MENU to start again." });
    }
    throw e;
  }
}

/** Scheduled by n8n every minute: tidy up and report what still needs doing. */
export async function sweep() {
  await expireOperations();
  const events = await pendingEvents();
  const [{ queued }] = await db.select({ queued: sql<number>`count(*)`.mapWith(Number) }).from(reportJobs)
    .where(or(eq(reportJobs.status, "queued"), and(eq(reportJobs.status, "running"), lt(reportJobs.startedAt, sql`now() - interval '5 minutes'`), lt(reportJobs.attempts, 3))));
  return { events, reportsQueued: queued };
}
