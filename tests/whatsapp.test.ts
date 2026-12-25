import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { attendanceRecords, integrationErrors, markRecords, mediaFiles, operations, reportJobs, waEvents } from "@/db/schema";
import type { OutboundMessage } from "@/db/schema";
import { runNextReport } from "@/server/reports";
import { ackOutbox, claimOutbox } from "@/server/whatsapp/outbox";
import { attachMedia, processEvent, sweep } from "@/server/whatsapp/process";
import { ingestWebhook } from "@/server/whatsapp/webhook";
import { world } from "./fixtures";

// Isolated stub for the photo reader: the real one calls the Claude API.
vi.mock("@/server/vision", async (orig) => {
  const real = await orig<typeof import("@/server/vision")>();
  return {
    ...real,
    readAttendanceSheet: vi.fn(async () => ({
      ok: true, model: "stub",
      reading: { rows: [
        { identifier: "001", mark: "present", note: "" }, { identifier: "002", mark: "absent", note: "" },
        { identifier: "003", mark: "unclear", note: "tick is smudged" }, { identifier: "", mark: "present", note: "torn corner" },
      ], sheetNotes: "" },
    })),
  };
});

const SECRET = "test-app-secret";
process.env.WHATSAPP_APP_SECRET = SECRET;
const PHONE = "919900000001";
let seq = 0;
let w: Awaited<ReturnType<typeof world>>;

beforeEach(async () => { w = await world({ whatsapp: PHONE }); });

function payload(msg: Record<string, unknown>, from = PHONE) {
  return { object: "whatsapp_business_account", entry: [{ id: "x", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { phone_number_id: "123" },
    messages: [{ from, id: `wamid.${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }],
  } }] }] };
}
const sign = (raw: Buffer) => "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex");

async function deliver(body: unknown) {
  const raw = Buffer.from(JSON.stringify(body));
  const { events } = await ingestWebhook(raw, sign(raw));
  for (const e of events) {
    if (e.type === "image") await attachMedia(e.id, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    await processEvent(e.id);
  }
  const out = await claimOutbox();
  for (const m of out) await ackOutbox(m.id, { ok: true, waMessageId: "sent" });
  return out.map((m) => m.message);
}
// Message text plus any tap-list / button rows, the way the faculty sees it.
const textOf = (m: OutboundMessage) => ("options" in m ? `${m.text}\n${m.options.map((o) => `${o.title}${o.description ? ` ${o.description}` : ""}`).join("\n")}` : "text" in m ? m.text : m.caption);
const say = async (text: string) => (await deliver(payload({ type: "text", text: { body: text } }))).map(textOf).join("\n---\n");
const tap = async (id: string) => (await deliver(payload({ type: "interactive", interactive: { type: "list_reply", list_reply: { id, title: id } } }))).map(textOf).join("\n---\n");

describe("whatsapp gateway", () => {
  it("rejects bad signatures, ignores unknown senders silently and dedupes Meta retries", async () => {
    const raw = Buffer.from(JSON.stringify(payload({ type: "text", text: { body: "hi" } })));
    await expect(ingestWebhook(raw, "sha256=deadbeef")).rejects.toMatchObject({ status: 401 });

    const stranger = Buffer.from(JSON.stringify(payload({ type: "text", text: { body: "hi" } }, "910000000000")));
    expect((await ingestWebhook(stranger, sign(stranger))).events).toHaveLength(0);
    expect(await claimOutbox()).toHaveLength(0);
    expect((await db.select().from(integrationErrors))[0].message).toMatch(/…0000/);

    const first = await ingestWebhook(raw, sign(raw));
    const replay = await ingestWebhook(raw, sign(raw));
    expect(first.events).toHaveLength(1);
    expect(replay.events).toHaveLength(0);
    await processEvent(first.events[0].id);
    expect((await processEvent(first.events[0].id)).processed).toBe(false); // already handled
  });

  it("main menu goes out as a tap list; each option appears once", async () => {
    const out = await deliver(payload({ type: "text", text: { body: "hi" } }));
    expect(out[0]).toMatchObject({ kind: "list" });
    expect(textOf(out[0])).toMatch(/✅ Mark attendance[\s\S]*❓ Help/);
    expect(out[0].kind === "list" && out[0].button).toBe("Open menu");
    expect(out[0].kind === "list" && out[0].text).not.toMatch(/Mark attendance/); // not repeated in the body
  });
});

describe("attendance by text", () => {
  it("section, subject and date are chosen; absentees in one message, everyone else present, saved only on Save", async () => {
    await say("hi");
    await say("1"); // ✅ Mark attendance
    await say("1"); // section A
    expect(await say("1")).toMatch(/Which date/); // subject
    expect(await tap("1")).toMatch(/Send the \*absent\* students/); // today -> one entry message
    const preview = await say("001, 002");
    expect(preview).toMatch(/Preview/);
    expect(preview).toMatch(/Present 3 · ❌ Absent 2/);
    expect(preview).toMatch(/Everyone else \(3\) is marked Present/);
    expect(preview).toMatch(/✅ Save/);
    expect(await db.select().from(attendanceRecords)).toHaveLength(0);
    const saved = await say("save"); // the button's words work as well as its number
    expect(saved).toMatch(/\*Saved\* · Section A · TST101/);
    expect(await db.select().from(attendanceRecords)).toHaveLength(5);
  });

  it("P: lists present students (rest absent); ALL marks everyone present", async () => {
    await say("hi"); await say("1"); await say("1"); await say("1"); await tap("1");
    expect(await say("P: 001, 002")).toMatch(/Present 2 · ❌ Absent 3/);
    await say("2"); // ✏️ Edit
    expect(await say("ALL")).toMatch(/Present 5 · ❌ Absent 0/);
    await say("1");
    expect((await db.select().from(attendanceRecords)).every((r) => r.status === "present")).toBe(true);
  });

  it("unknown USN suffixes are flagged and nothing is saved", async () => {
    await say("Section: A\nSubject: TST101\nDate: 01-12-2026\nAbsent: 004, 099");
    const out = await say("cancel");
    expect(out).toMatch(/Cancelled\. Nothing was saved/);
    expect(await db.select().from(attendanceRecords)).toHaveLength(0);
  });

  it("one-shot message previews directly; marking the same class again shows the change", async () => {
    let out = await say("Section: A\nSubject: TST101\nDate: 01-12-2026\nAbsent: 004");
    expect(out).toMatch(/4 students in this section were not listed/);
    out = await say("1"); // mark others present
    await say("1"); // confirm
    out = await say("Section: A\nSubject: TST101\nDate: 01-12-2026\nAbsent: 005");
    expect(out).toMatch(/Is this a correction|Changes to saved attendance|Preview/);
  });
});

describe("attendance from a photo", () => {
  it("keeps the original image, flags unclear rows and requires corrections and confirmation", async () => {
    let out = (await deliver(payload({ type: "image", image: { id: "media-1", mime_type: "image/jpeg" } }))).map(textOf).join("\n");
    expect(out).toMatch(/Photo received/);
    await say("1"); // section A
    await say("1"); // subject
    out = await tap("1"); // today -> reads the stored image
    expect(out).toMatch(/Read from your photo/);
    expect(out).toMatch(/tick is smudged/);
    expect(out).toMatch(/identifier could not be read/);
    expect(await db.select().from(attendanceRecords)).toHaveLength(0);
    const [img] = await db.select().from(mediaFiles);
    expect([...img.data]).toEqual([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

    out = await say("Present: 003\nAbsent: 004, 005");
    expect(out).toMatch(/Save this attendance\?/);
    out = await say("1");
    expect(out).toMatch(/Saved/);
    const rows = await db.select().from(attendanceRecords);
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.source === "whatsapp_image")).toBe(true);
    const [op] = await db.select().from(operations);
    expect(op.extracted).toMatchObject({ model: "stub" }); // raw reading kept apart from confirmed values
    expect(op.mediaId).toBe(img.id);
  });

  it("a photo sent after choosing the class in Mark Attendance is read for that class", async () => {
    await say("menu");
    await say("1"); // mark attendance
    await say("1"); // section A
    await say("1"); // subject
    let out = await tap("1"); // today
    expect(out).toMatch(/Send its photo/); // then sends the photo instead of typing
    out = (await deliver(payload({ type: "image", image: { id: "media-2", mime_type: "image/jpeg" } }))).map(textOf).join("\n");
    expect(out).not.toMatch(/Which section/);
    expect(out).toMatch(/Read from your photo/);
  });
});

describe("marks, records and reports", () => {
  it("creates an assessment, previews marks with rejections, saves accepted ones", async () => {
    await say("2"); // from expired/fresh state: shows menu
    await say("menu");
    await say("3"); // marks
    await say("1"); // enter
    await say("1"); // section A
    await say("1"); // subject
    await say("1"); // new assessment (only option)
    await say("1"); // IA 1
    expect(await say("20")).toMatch(/Created IA 1 \(out of 20\)/);
    const p = await say("001 - 18\n002 - 25\n003 - 19.5");
    expect(p).toMatch(/To save \(2\)/);
    expect(p).toMatch(/002 25: 25 is more than the maximum of 20/);
    expect(await say("1")).toMatch(/Saved 2 marks/);
    expect(await db.select().from(markRecords)).toHaveLength(2);
  });

  it("looks up a student by full USN and by section suffix", async () => {
    await say("menu");
    await say("4");
    expect(await say("1TS26XX002")).toMatch(/Student A2\n1TS26XX002 · Section A/);
    await say("4");
    await say("1"); // section A
    expect(await say("003")).toMatch(/Student A3/);
  });

  it("queues an Excel report, generates it and hands n8n a document message", async () => {
    await say("menu");
    await say("5");
    await say("1"); // attendance
    await say("2"); // one section
    await say("1"); // A
    await say("1"); // all subjects
    expect(await tap("1")).toMatch(/Report request\*\nType: Attendance report\nFor: Section A/); // all dates
    expect(await say("1")).toMatch(/being prepared/);
    expect((await sweep()).reportsQueued).toBe(1);
    expect(await runNextReport()).toMatchObject({ status: "ready" });
    const out = await claimOutbox();
    expect(out[0].message).toMatchObject({ kind: "document", filename: expect.stringMatching(/\.xlsx$/) });
    expect(out[0].reportId).toBeTruthy();
    const [job] = await db.select().from(reportJobs);
    expect(job.source).toBe("whatsapp_text");
  });
});

describe("delivery reliability", () => {
  it("failed sends retry with backoff, then stop", async () => {
    await say("hi");
    await deliver(payload({ type: "text", text: { body: "help" } }));
    const raw = Buffer.from(JSON.stringify(payload({ type: "text", text: { body: "menu" } })));
    const { events } = await ingestWebhook(raw, sign(raw));
    await processEvent(events[0].id);
    const [m] = await claimOutbox();
    await ackOutbox(m.id, { ok: false, error: "Graph 500" });
    expect(await claimOutbox()).toHaveLength(0); // backing off
    const ev = await db.select().from(waEvents);
    expect(ev.every((e) => e.status === "done")).toBe(true);
  });
});
