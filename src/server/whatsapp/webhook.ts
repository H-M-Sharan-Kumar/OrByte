import { createHmac } from "node:crypto";
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { faculty, integrationErrors, waEvents } from "@/db/schema";
import { safeEqual } from "../auth";
import { AppError } from "../core";

/** Meta signs the exact request bytes with the app secret. */
export function verifySignature(rawBody: Buffer, header: string | null, appSecret = process.env.WHATSAPP_APP_SECRET) {
  if (!appSecret) throw new AppError(503, "not_configured", "WHATSAPP_APP_SECRET is not set.");
  if (!header?.startsWith("sha256=")) return false;
  const expected = "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqual(expected, header);
}

type MetaMessage = {
  from: string; id: string; timestamp: string; type: string;
  text?: { body: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  button?: { payload?: string; text?: string };
  image?: { id: string; mime_type?: string; caption?: string };
  document?: { id: string; mime_type?: string; caption?: string };
};

export type InboundMessage = { waMessageId: string; from: string; sentAt: Date; type: string; text?: string; replyId?: string; mediaId?: string; mime?: string };

export function parseWebhook(body: unknown): { messages: InboundMessage[]; phoneNumberIds: string[] } {
  const messages: InboundMessage[] = [];
  const phoneNumberIds: string[] = [];
  const entries = (body as { entry?: { changes?: { field?: string; value?: { metadata?: { phone_number_id?: string }; messages?: MetaMessage[] } }[] }[] })?.entry ?? [];
  for (const entry of entries) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (value?.metadata?.phone_number_id) phoneNumberIds.push(value.metadata.phone_number_id);
      for (const m of value?.messages ?? []) {
        const base = { waMessageId: m.id, from: m.from.replace(/\D/g, ""), sentAt: new Date(Number(m.timestamp) * 1000) };
        if (m.type === "text") messages.push({ ...base, type: "text", text: m.text?.body ?? "" });
        else if (m.type === "interactive") {
          const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
          messages.push({ ...base, type: "reply", replyId: r?.id, text: r?.title });
        } else if (m.type === "button") messages.push({ ...base, type: "reply", replyId: m.button?.payload, text: m.button?.text });
        else if (m.type === "image" && m.image) messages.push({ ...base, type: "image", mediaId: m.image.id, mime: m.image.mime_type, text: m.image.caption });
        else if (m.type === "document" && m.document && /^image\//.test(m.document.mime_type ?? "")) {
          messages.push({ ...base, type: "image", mediaId: m.document.id, mime: m.document.mime_type, text: m.document.caption });
        } else messages.push({ ...base, type: "unsupported" });
      }
    }
  }
  return { messages, phoneNumberIds };
}

const mask = (n: string) => `…${n.slice(-4)}`;

/**
 * Verified webhook → stored events. Unknown senders are dropped (no reply, nothing revealed).
 * Duplicate deliveries of the same WhatsApp message id are ignored, so Meta retries are safe.
 * Returns what n8n must do next: download media for image events, then process each event.
 */
export async function ingestWebhook(rawBody: Buffer, signature: string | null) {
  if (!verifySignature(rawBody, signature)) throw new AppError(401, "bad_signature", "Signature check failed.");
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(400, "bad_json", "Body is not JSON.");
  }
  const { messages, phoneNumberIds } = parseWebhook(body);
  const expectedPhone = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (expectedPhone && phoneNumberIds.some((p) => p !== expectedPhone)) {
    await db.insert(integrationErrors).values({ origin: "webhook", message: "Webhook for a different WhatsApp phone number was ignored." });
    return { events: [] };
  }
  if (!messages.length) return { events: [] };
  const senders = [...new Set(messages.map((m) => m.from))];
  const known = await db.select({ id: faculty.id, whatsappNumber: faculty.whatsappNumber }).from(faculty)
    .where(and(inArray(faculty.whatsappNumber, senders), eq(faculty.active, true)));
  const byNumber = new Map(known.map((f) => [f.whatsappNumber!, f.id]));
  const events: { id: string; type: string; waMediaId: string | null }[] = [];
  for (const m of messages) {
    const facultyId = byNumber.get(m.from);
    if (!facultyId) {
      await db.insert(integrationErrors).values({ origin: "webhook", message: `Message from unregistered number ${mask(m.from)} ignored.` });
      continue;
    }
    const [row] = await db.insert(waEvents).values({
      waMessageId: m.waMessageId, facultyId, type: m.type, sentAt: m.sentAt,
      payload: { text: m.text?.slice(0, 4096), replyId: m.replyId, mediaId: m.mediaId, mime: m.mime },
    }).onConflictDoNothing({ target: waEvents.waMessageId }).returning({ id: waEvents.id, type: waEvents.type });
    if (row) events.push({ id: row.id, type: row.type, waMediaId: m.mediaId ?? null });
  }
  return { events };
}

/** Events that need (re)processing: never finished, or stuck mid-way for 2+ minutes. */
export async function pendingEvents() {
  const rows = await db.select({ id: waEvents.id, type: waEvents.type, payload: waEvents.payload, mediaId: waEvents.mediaId }).from(waEvents)
    .where(and(
      lt(waEvents.attempts, 3),
      or(
        eq(waEvents.status, "received"),
        eq(waEvents.status, "failed"),
        and(eq(waEvents.status, "processing"), lt(waEvents.lockedAt, sql`now() - interval '2 minutes'`)),
      ),
      sql`${waEvents.createdAt} > now() - interval '1 day'`,
    ))
    .orderBy(waEvents.sentAt).limit(20);
  return rows.map((r) => ({ id: r.id, type: r.type, waMediaId: r.type === "image" && !r.mediaId ? (r.payload.mediaId ?? null) : null }));
}
