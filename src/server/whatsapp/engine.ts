/**
 * WhatsApp conversation: one faculty, one state per number. Every academic read and write goes through the
 * same services the website uses; this file only turns messages into service calls and replies.
 * States (step): started, attendance_menu, marks_menu, awaiting_section, awaiting_subject, awaiting_session,
 * awaiting_class (timetable), awaiting_held, awaiting_reschedule, awaiting_slot, awaiting_input, awaiting_image, awaiting_review, awaiting_confirmation,
 * awaiting_assessment, awaiting_category, awaiting_max, awaiting_student, report_type, report_scope,
 * report_subject, report_dates, report_confirmation. Outcomes saved/cancelled/failed/expired return to "started".
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { CATEGORIES, type Category, type Option, type OutboundMessage, type ReportRequest, type Source, sections, subjects } from "@/db/schema";
import {
  type AttendancePreview, attendanceStats, classSheet, overall, previewAttendance, sessionsOn, setClassStatus, type Unlisted,
} from "../attendance";
import { createResetCode } from "../auth";
import { daySchedule } from "../timetable";
import { type Actor, AppError, formatDate, isDate, today } from "../core";
import { matcher, suffix } from "../identity";
import { assessmentSheet, createAssessment, listAssessments, type MarksPreview, previewMarks } from "../marks";
import { getImage } from "../media";
import { cancelOperation, confirmOperation } from "../operations";
import { createReport, TYPE_LABEL } from "../reports";
import { classInfo, getSetup, roster } from "../setup";
import { findStudent, studentProfile } from "../students";
import { readAttendanceSheet, readingToTokens } from "../vision";

type Flow = "mark" | "view" | "edit" | "upload" | "summary" | "status" | "marks_enter" | "marks_review" | "record" | "report";
type Method = "present" | "absent" | "both";
type Choice = { n: string; v: string; t: string };
export type Data = {
  flow?: Flow; sectionId?: string; sectionSubjectId?: string; date?: string; slot?: string; method?: Method;
  present?: string[]; absent?: string[]; unclear?: { token: string; note: string }[]; extracted?: unknown; mediaId?: string;
  unlisted?: Unlisted; opId?: string; assessmentId?: string; category?: Category; gotPresent?: boolean;
  report?: Partial<ReportRequest>; choices?: Choice[]; timetableEntryId?: string;
  last?: { sectionId?: string; sectionSubjectId?: string };
};
export type State = { step: string; data: Data };
export type Input = { text: string; replyId?: string; mediaId?: string };
export type Faculty = { id: string; name: string };
type Out = { step: string; data: Data; messages: OutboundMessage[]; reportQueued?: boolean };

// ---------- message helpers ----------

const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
const say = (text: string): OutboundMessage => ({ kind: "text", text: cut(text, 4096) });

/** What the tap-list button says at each step, so the faculty knows what opens (WhatsApp allows 20 characters). */
const BUTTON: Record<string, string> = {
  started: "Open menu", attendance_menu: "Open menu", marks_menu: "Open menu",
  awaiting_section: "Pick a section", awaiting_subject: "Pick a subject", awaiting_class: "Pick a class",
  awaiting_assessment: "Pick an assessment", awaiting_category: "Pick a category", awaiting_slot: "Pick a class",
  awaiting_student: "Pick a section", awaiting_review: "Pick an option", report_subject: "Pick subjects",
};

/**
 * Menu. Sent as buttons (≤3, no descriptions) or a tap list (≤10); each option appears once, without number
 * clutter, and the message says which button to tap. Plain numbered text only when it cannot be interactive.
 * Typing the number or the option's words always works.
 */
function menu(prompt: string, items: { title: string; description?: string; value: string }[], footer?: string, button = "Choose") {
  const choices: Choice[] = items.map((it, i) => ({ n: String(i + 1), v: it.value, t: it.title }));
  const buttons = items.length <= 3 && !items.some((it) => it.description);
  const hint = buttons ? "" : `\n\n👇 Tap *${button}*`;
  const body = `${prompt}${hint}${footer ? `\n\n${footer}` : ""}`;
  const plain = `${prompt}\n\n${items.map((it, i) => `${i + 1}. ${it.title}${it.description ? ` · ${it.description}` : ""}`).join("\n")}\n\nReply with a number.${footer ? `\n\n${footer}` : ""}`;
  const options: Option[] = items.map((it, i) => ({ id: String(i + 1), title: cut(it.title, buttons ? 20 : 24), description: it.description ? cut(it.description, 72) : undefined }));
  let message: OutboundMessage;
  if (body.length > 1024 || items.length > 10) message = say(plain);
  else if (buttons) message = { kind: "buttons", text: body, options };
  else message = { kind: "list", text: body, button, options };
  return { message, choices };
}

/** Plain words of a title or reply, so "✅ Save" and "save" match. */
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

function picked(data: Data, input: Input): string | null {
  const token = (input.replyId ?? input.text).trim().toLowerCase().replace(/\.$/, "");
  const c = data.choices?.find((c) => c.n === token || c.v === token || (norm(token) !== "" && norm(c.t) === norm(token)));
  return c?.v ?? null;
}

function ask(step: string, data: Data, prompt: string, items: { title: string; description?: string; value: string }[], footer?: string, before: OutboundMessage[] = []): Out {
  const m = menu(prompt, items, footer, BUTTON[step]);
  return { step, data: { ...data, choices: m.choices }, messages: [...before, m.message] };
}

const BACK = "_0 = back · MENU = main menu_";

export function parseDate(text: string): string | null {
  const t = text.trim().toLowerCase();
  if (t === "today") return today();
  if (t === "yesterday") {
    const d = new Date(`${today()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  let m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isDate(iso) ? iso : null;
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m && isDate(t) ? t : null;
}

const tokens = (text: string) => text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean).filter((s) => s.toLowerCase() !== "none");

/** "Present: 006, 010" / "Absent: 012" lines (P:/A: accepted). Returns null if no such line. */
export function parseLabeled(text: string) {
  const present: string[] = [];
  const absent: string[] = [];
  let found = false;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(present|absent|p|a)\s*[:\-]\s*(.*)$/i);
    if (!m) continue;
    found = true;
    (m[1].toLowerCase().startsWith("p") ? present : absent).push(...tokens(m[2]));
  }
  return found ? { present, absent } : null;
}

// ---------- menus ----------

const MAIN = [
  { title: "✅ Mark attendance", description: "today's class, a few taps", value: "mark" },
  { title: "📋 Attendance", description: "view, edit, summary", value: "attendance" },
  { title: "📝 Marks", description: "enter or review", value: "marks" },
  { title: "🎓 Student record", value: "records" },
  { title: "📊 Excel report", value: "reports" },
  { title: "❓ Help", value: "help" },
];
const ATTENDANCE: { title: string; description?: string; value: string }[] = [
  { title: "✅ Mark attendance", value: "mark" },
  { title: "👀 View a class", value: "view" }, { title: "✏️ Edit a class", value: "edit" },
  { title: "📈 Summary", description: "percent per student", value: "summary" },
  { title: "🚫 Class not held", description: "cancelled or rescheduled", value: "status" },
];
const SAVE = (photo = false) => [{ title: "✅ Save", value: "confirm" }, { title: photo ? "✏️ Correct" : "✏️ Edit", value: "edit" }, { title: "✖️ Cancel", value: "cancel" }];
const REPORT_TYPES = [{ title: "📋 Attendance", value: "attendance" }, { title: "📝 Marks", value: "marks" }, { title: "📊 Complete", value: "complete" }];

const fresh = (data: Data): Data => ({ last: data.last });
const main = (data: Data, before: OutboundMessage[] = []) =>
  ask("started", fresh(data), "👋 *OrByte*\nWhat would you like to do?", MAIN, "📷 Paper sheet? Just send its photo.", before);
const attendanceMenu = (data: Data, before: OutboundMessage[] = []) =>
  ask("attendance_menu", fresh(data), "📋 *Attendance*", ATTENDANCE, BACK, before);
const marksMenu = (data: Data, before: OutboundMessage[] = []) =>
  ask("marks_menu", fresh(data), "📝 *Marks*", [{ title: "📝 Enter marks", value: "enter" }, { title: "👀 Review marks", value: "review" }], BACK, before);

const HELP = `❓ *OrByte help*

✅ *Mark attendance:* menu → 1, pick the section and the class, then send the absent USN endings (006, 012). Send *ALL* if everyone was present.

📷 *Paper sheet:* send its photo at any time. You check it before anything is saved.

⚡ *All in one message:*
Section: A
Subject: <subject code>
Absent: 006, 012

📝 *Marks in one message:*
Section: A
Subject: <subject code>
Assessment: IA 1
006 - 18

*MENU* main menu · *0* back · *CANCEL* stop
Nothing is saved until you tap ✅ Save.
🔑 Forgot your website password? Send *PASSWORD*.`;

// ---------- pickers ----------

async function askSection(data: Data, flow: Flow, prompt = "Which section?"): Promise<Out> {
  const setup = await getSetup();
  if (!setup.sections.length) return main(data, [say("No sections are set up yet. Add them on the OrByte website under Academic Setup.")]);
  return ask("awaiting_section", { ...data, flow }, prompt, setup.sections.map((s) => ({ title: `Section ${s.name}`, description: `${s.students} students`, value: s.id })), BACK);
}

async function askSubject(data: Data, before: OutboundMessage[] = []): Promise<Out> {
  const setup = await getSetup();
  const sec = setup.sections.find((s) => s.id === data.sectionId);
  if (!sec?.subjects.length) return main(data, [say("No subjects are assigned to this section yet. Assign them on the OrByte website under Academic Setup.")]);
  return ask("awaiting_subject", data, `🏫 *Section ${sec.name}*\nWhich subject?`, sec.subjects.map((s) => ({ title: s.name, description: s.code, value: s.sectionSubjectId })), BACK, before);
}

const askDate = (data: Data) =>
  ask("awaiting_session", data, "📅 *Which date?*", [{ title: "📅 Today", value: "today" }, { title: "📆 Yesterday", value: "yesterday" }], "Or type it as DD-MM-YYYY.");

const label = (info: { sectionName: string; subjectCode: string }, d: Data) =>
  `Section ${info.sectionName} · ${info.subjectCode} · ${formatDate(d.date!)}${d.slot ? ` (${d.slot})` : ""}`;

/** One message records the whole class: absentees by default, everyone else present. */
const ENTRY = "Send the *absent* students' USN endings:\n006, 012, 015\n\n• Everyone present? Send *ALL*\n• Listing present students instead? Start with *P:*\n• Have the paper sheet? Send its photo 📷";

async function askInput(data: Data, before: OutboundMessage[] = []): Promise<Out> {
  const info = await classInfo(data.sectionSubjectId!);
  return {
    step: "awaiting_input",
    data: { ...data, flow: "mark", choices: [], method: undefined, present: [], absent: [], unlisted: undefined, gotPresent: undefined },
    messages: [...before, say(`✅ *${label(info, data)}*\n\n${ENTRY}`)],
  };
}

/** "006, 012" → absent, rest present · "ALL" → all present · "P: 001" → present, rest absent · both labels → as given. */
function readEntry(data: Data, text: string): Data | null {
  if (/^(all|all present|everyone|nobody absent)$/i.test(text.trim())) return { ...data, present: [], absent: [], method: "absent", unlisted: "present" };
  const lists = parseLabeled(text);
  if (lists) {
    const both = lists.present.length > 0 && lists.absent.length > 0;
    return { ...data, ...lists, method: both ? "both" : lists.present.length ? "present" : "absent", unlisted: both ? undefined : lists.present.length ? "absent" : "present" };
  }
  const list = tokens(text);
  return list.length ? { ...data, present: [], absent: list, method: "absent", unlisted: "present" } : null;
}

// ---------- attendance ----------

const WHEN: Record<string, string> = { conducted: "already recorded", cancelled: "marked cancelled", rescheduled: "marked rescheduled", holiday: "holiday", scheduled: "not recorded yet", upcoming: "upcoming" };

/** The section's timetable for the date proposes the class; the faculty picks one (or another subject) and confirms it was held. */
async function askClass(data: Data, before: OutboundMessage[] = []): Promise<Out> {
  const day = await daySchedule(data.date!, data.sectionId);
  const items = day.periods.flatMap((p) => p.options.filter((o) => o.sectionSubjectId).map((o) => ({
    title: `${o.subjectName}${o.group ? ` ${o.group}` : ""}`,
    description: `🕘 ${p.start}–${p.end} · ${o.subjectCode} · ${WHEN[o.state] ?? o.state}${p.holiday ? " · holiday" : ""}`,
    value: `t:${p.entryId}|${o.sectionSubjectId}`,
  })));
  const sec = day.periods[0]?.sectionName;
  if (!items.length) {
    return askSubject({ ...data, timetableEntryId: undefined }, [...before, say(`No timetable classes are scheduled for this section on ${formatDate(data.date!)}. Choose the subject you taught.`)]);
  }
  return ask("awaiting_class", data, `🏫 *Section ${sec}* · ${formatDate(data.date!)}\nWhich class?`,
    [...items, { title: "📅 Another date", value: "date" }, { title: "➕ Another subject", description: "not in the timetable", value: "other" }], BACK, before);
}

async function askHeld(data: Data): Promise<Out> {
  const info = await classInfo(data.sectionSubjectId!);
  return ask("awaiting_held", data, `*${label(info, data)}*\nWas this class held?`, [
    { title: "✅ Yes, held", value: "held" }, { title: "🚫 Cancelled", value: "cancelled" }, { title: "🔁 Rescheduled", value: "rescheduled" },
  ], BACK);
}

/** "12-09-2026" or "12-09-2026 10:45-11:35" → "2026-09-12" / "2026-09-12 10:45-11:35". */
export function parseReschedule(text: string): string | null {
  const m = text.trim().match(/^(\S+)(?:\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2}))?$/);
  const date = m && parseDate(m[1]);
  if (!date) return null;
  const pad = (t: string) => t.padStart(5, "0");
  return m[2] ? `${date} ${pad(m[2])}-${pad(m[3])}` : date;
}

const actorOf = (me: Faculty, source: Source = "whatsapp_text"): Actor => ({ facultyId: me.id, source });

async function afterDate(me: Faculty, data: Data): Promise<Out> {
  const sessions = await sessionsOn(data.sectionSubjectId!, data.date!);
  const info = await classInfo(data.sectionSubjectId!);
  const name = (slot: string) => (slot ? `Class ${slot}` : "Main class");
  if (data.flow === "view" || data.flow === "edit") {
    if (!sessions.length) return attendanceMenu(data, [say(`No attendance has been recorded for Section ${info.sectionName} · ${info.subjectCode} on ${formatDate(data.date!)}.`)]);
    if (sessions.length > 1 && data.slot === undefined) {
      return ask("awaiting_slot", data, "Two or more classes were recorded that day. Which one?", sessions.map((s) => ({ title: name(s.slot), description: s.status === "cancelled" ? "cancelled" : undefined, value: `s:${s.slot}` })), BACK);
    }
    const slot = data.slot ?? sessions[0].slot;
    return data.flow === "view" ? showClass(data, slot) : startEdit(data, slot);
  }
  if (sessions.length && data.slot === undefined) {
    return ask("awaiting_slot", data, `*${label(info, data)}* is already recorded. Correct it, or add another class that day?`,
      [...sessions.map((s) => ({ title: `✏️ Update ${name(s.slot)}`, value: `s:${s.slot}` })), { title: "➕ Another class", value: "new" }], BACK);
  }
  const d = { ...data, slot: data.slot ?? "" };
  if (d.flow === "upload") return d.mediaId ? readImage(me, d) : { step: "awaiting_image", data: d, messages: [say(`📷 *${label(info, d)}*\nNow send the photo of the attendance sheet.`)] };
  return askInput(d);
}

async function showClass(data: Data, slot: string): Promise<Out> {
  const sheet = await classSheet({ sectionSubjectId: data.sectionSubjectId!, date: data.date!, slot });
  const by = (s: "present" | "absent" | null) => sheet.students.filter((x) => x.status === s);
  const list = (xs: { usn: string; name: string }[]) => (xs.length ? xs.map((x) => `${suffix(x.usn)} ${x.name}`).join("\n") : "none");
  const status = sheet.session?.status === "cancelled" ? "\n🚫 Marked cancelled, not counted." : "";
  const text = `👀 *${label(sheet.class, { ...data, slot })}*${status}\n✅ Present ${by("present").length} · ❌ Absent ${by("absent").length} · ⬜ Unmarked ${by(null).length}\n\n❌ *Absent*\n${list(by("absent"))}${by(null).length ? `\n\n⬜ *Unmarked*\n${list(by(null))}` : ""}\n\n✅ *Present*\n${by("present").map((x) => suffix(x.usn)).join(", ") || "none"}`;
  return attendanceMenu(data, [say(text)]);
}

async function startEdit(data: Data, slot: string): Promise<Out> {
  const shown = await showClass(data, slot);
  return {
    step: "awaiting_input", data: { ...fresh(data), flow: "edit", sectionId: data.sectionId, sectionSubjectId: data.sectionSubjectId, date: data.date, slot },
    messages: [shown.messages[0], say(CHANGES)],
  };
}

function previewText(p: AttendancePreview, fromPhoto: boolean) {
  const names = (xs: { usn: string; name: string }[], max = 40) =>
    xs.length > max ? `${xs.slice(0, max).map((x) => suffix(x.usn)).join(", ")} and ${xs.length - max} more` : xs.map((x) => `${suffix(x.usn)} ${x.name}`).join("\n");
  const lines = [
    fromPhoto ? "📷 *Read from your photo* · check every entry" : "📋 *Preview* · not saved yet",
    `*${label(p.class, { date: p.class.date, slot: p.class.slot })}*`,
    `✅ Present ${p.counts.present} · ❌ Absent ${p.counts.absent} · ⬜ Unmarked ${p.counts.unmarked} (of ${p.counts.total})`,
  ];
  if (p.absent.length) lines.push(`\n❌ *Absent*\n${names(p.absent)}`);
  if (p.counts.unmarked && p.unmarked.length <= 40) lines.push(`\n⬜ *Unmarked*\n${names(p.unmarked)}`);
  if (p.corrections.length) lines.push(`\n🔁 *Changes to saved attendance*\n${p.corrections.map((c) => `${suffix(c.usn)} ${c.name}: ${cap(c.from)} → ${cap(c.to)}`).join("\n")}`);
  if (p.filledUnlisted) lines.push(`\nEveryone else (${p.filledUnlisted.count}) is marked ${cap(p.filledUnlisted.status)}.`);
  const blocking = p.issues.filter((i) => i.blocking);
  const warnings = p.issues.filter((i) => !i.blocking);
  if (blocking.length) lines.push(`\n⚠️ *Needs your attention*\n${blocking.map((i) => `• ${i.message}`).join("\n")}`);
  if (warnings.length) lines.push(`\nℹ️ *Note*\n${warnings.map((i) => `• ${i.message}`).join("\n")}`);
  return lines.join("\n");
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

async function runPreview(me: Faculty, data: Data): Promise<Out> {
  const fromPhoto = data.flow === "upload";
  const source: Source = fromPhoto ? "whatsapp_image" : "whatsapp_text";
  let p: AttendancePreview;
  try {
    p = await previewAttendance(actorOf(me, source), {
      sectionSubjectId: data.sectionSubjectId!, date: data.date!, slot: data.slot, present: data.present ?? [], absent: data.absent ?? [],
      unclear: data.unclear, unlisted: data.unlisted ?? (data.flow === "edit" ? "leave" : "ask"), mediaId: data.mediaId, extracted: data.extracted,
      timetableEntryId: data.timetableEntryId,
    });
  } catch (e) {
    if (e instanceof AppError && e.status < 500) return attendanceMenu(data, [say(`Nothing was saved. ${e.message}`)]);
    throw e;
  }
  const text = say(previewText(p, fromPhoto));
  const d = { ...data, last: { sectionId: data.sectionId, sectionSubjectId: data.sectionSubjectId } };
  if (p.canConfirm) {
    return ask("awaiting_confirmation", { ...d, opId: p.operationId! }, "Save this attendance?", SAVE(fromPhoto), undefined, [text]);
  }
  const blocking = p.issues.some((i) => i.blocking);
  if (p.needsDecision && !blocking) {
    const n = p.needsDecision.unlistedCount;
    const options = data.method === "present" && !fromPhoto
      ? [{ title: `❌ Other ${n} absent`, value: "absent" }, { title: "⬜ Leave unmarked", value: "leave" }]
      : data.method === "absent" && !fromPhoto
        ? [{ title: `✅ Other ${n} present`, value: "present" }, { title: "⬜ Leave unmarked", value: "leave" }]
        : [{ title: `✅ Other ${n} present`, value: "present" }, { title: `❌ Other ${n} absent`, value: "absent" }, { title: "⬜ Leave unmarked", value: "leave" }];
    return ask("awaiting_review", d, `${n} students in this section were not ${fromPhoto ? "found on the sheet" : "listed"}. How should they be recorded?`,
      [...options, { title: fromPhoto ? "✏️ Correct" : "✏️ Re-enter list", value: "edit" }, { title: "✖️ Cancel", value: "cancel" }], undefined, [text]);
  }
  if (!blocking && !p.changedCount) return main(data, [text, say("ℹ️ Nothing to change: this already matches the saved attendance.")]);
  if (fromPhoto) return { step: "awaiting_input", data: d, messages: [text, say(correctionHelp)] };
  return { step: "awaiting_input", data: { ...d, present: [], absent: [], method: data.method }, messages: [text, say(`✏️ Please send it again with corrections.\n\n${data.flow === "edit" ? CHANGES : ENTRY}`)] };
}

const CHANGES = "✏️ Send only the changes:\nAbsent: 006, 012\nPresent: 015";
const correctionHelp = "✏️ Send corrections like:\nPresent: 006, 010\nAbsent: 012\n\nThey replace what was read for those students. Unreadable entries are dropped; anyone left out is checked against the class list before saving.";

async function readImage(me: Faculty, data: Data): Promise<Out> {
  const img = await getImage(data.mediaId!, me.id);
  const result = await readAttendanceSheet(img.data, img.mime);
  if (!result.ok) {
    return askInput({ ...data, flow: "mark", mediaId: undefined }, [say(`⚠️ ${result.message} Your photo has been kept; please type this attendance instead.`)]);
  }
  const t = readingToTokens(result.reading);
  const notes = result.reading.sheetNotes ? [say(`ℹ️ About the sheet: ${result.reading.sheetNotes}`)] : [];
  const out = await runPreview(me, { ...data, method: undefined, unlisted: undefined, ...t, extracted: { model: result.model, reading: result.reading } });
  return { ...out, messages: [...notes, ...out.messages] };
}

async function applyCorrections(data: Data, text: string): Promise<Data | null> {
  const c = parseLabeled(text);
  if (!c) return null;
  const info = await classInfo(data.sectionSubjectId!);
  const match = matcher(await roster(info.sectionId));
  const idOf = (tok: string) => { const m = match(tok); return "student" in m ? m.student.id : null; };
  const corrected = new Set([...c.present, ...c.absent].map(idOf).filter(Boolean));
  const keep = (tok: string) => { const id = idOf(tok); return id !== null && !corrected.has(id); };
  return {
    ...data,
    present: [...(data.present ?? []).filter(keep), ...c.present],
    absent: [...(data.absent ?? []).filter(keep), ...c.absent],
    unclear: (data.unclear ?? []).filter((u) => u.token && keep(u.token)),
    unlisted: undefined,
  };
}

async function confirm(me: Faculty, data: Data, then: (d: Data, m: OutboundMessage[]) => Out | Promise<Out>): Promise<Out> {
  try {
    const r = await confirmOperation(actorOf(me), data.opId!);
    const text = r.kind === "attendance"
      ? `✅ *Saved* · ${r.label}\n✅ Present ${r.present} · ❌ Absent ${r.absent} · ⬜ Unmarked ${Math.max(0, r.total - r.present - r.absent)} (of ${r.total})${r.corrected ? `\n🔁 ${r.corrected} corrections recorded.` : ""}`
      : `✅ *Saved ${r.saved} marks* · ${r.label}${r.corrected ? `\n🔁 ${r.corrected} corrections recorded.` : ""}`;
    return then({ ...data, opId: undefined }, [say(text)]);
  } catch (e) {
    if (e instanceof AppError && e.status < 500) return main(data, [say(`Nothing was saved. ${e.message}`)]);
    throw e;
  }
}

async function summary(data: Data): Promise<Out> {
  const info = await classInfo(data.sectionSubjectId!);
  const stats = await attendanceStats({ sectionId: info.sectionId, subjectId: info.subjectId });
  const people = new Map((await roster(info.sectionId)).map((s) => [s.id, s]));
  if (!stats.length) return attendanceMenu(data, [say(`No classes have been recorded yet for Section ${info.sectionName} · ${info.subjectCode}.`)]);
  const lines = stats.filter((s) => people.has(s.studentId))
    .sort((a, b) => people.get(a.studentId)!.usn.localeCompare(people.get(b.studentId)!.usn))
    .map((s) => `${suffix(people.get(s.studentId)!.usn)} ${s.percent === null ? "n/a" : `${s.percent}%`} (${s.present}/${s.present + s.absent})${s.unmarked ? ` ${s.unmarked} unmarked` : ""}`);
  const total = overall(stats);
  return attendanceMenu(data, [say(`📈 *Summary · Section ${info.sectionName} · ${info.subjectCode}*\nClasses held: ${stats[0].conducted} · Class overall: ${total.percent ?? "n/a"}%\n\n${lines.join("\n")}\n\n_Counts only classes where the student was marked. Cancelled classes are left out._`)]);
}

// ---------- marks ----------

async function askAssessment(data: Data): Promise<Out> {
  const list = await listAssessments({ sectionSubjectId: data.sectionSubjectId });
  const items = list.map((a) => ({ title: a.name, description: `out of ${a.maxMarks}, ${a.entered}/${a.rosterSize} entered`, value: a.id }));
  if (data.flow === "marks_enter") items.push({ title: "New assessment", description: "create one", value: "new" });
  if (!items.length) return marksMenu(data, [say("No assessments exist for this subject yet. Choose Enter marks to create one.")]);
  return ask("awaiting_assessment", data, "Which assessment?", items, BACK);
}

function marksText(p: MarksPreview) {
  const a = p.assessment;
  const lines = [`📋 *Preview* · not saved yet\n*Section ${a.class.sectionName} · ${a.class.subjectCode} · ${a.name}* (out of ${a.maxMarks})`];
  const changed = p.accepted.filter((r) => r.score !== r.before);
  if (changed.length) lines.push(`\nTo save (${changed.length}):\n${changed.map((r) => `${suffix(r.usn)} ${r.name}: ${r.score}${r.before !== null ? ` (was ${r.before})` : ""}`).join("\n")}`);
  if (p.unchanged) lines.push(`\n${p.unchanged} entries already match the saved marks.`);
  if (p.rejected.length) lines.push(`\nNot accepted (${p.rejected.length}), these will NOT be saved:\n${p.rejected.map((r) => `- ${r.token}${r.score ? ` ${r.score}` : ""}: ${r.message}`).join("\n")}`);
  lines.push(`\nAfter saving, ${p.missingAfterSave} of ${p.rosterSize} students will still have no marks for this assessment.`);
  return lines.join("\n");
}

async function sheetText(assessmentId: string) {
  const s = await assessmentSheet(assessmentId);
  const a = s.assessment;
  const entered = s.students.filter((x) => x.score !== null);
  const missing = s.students.filter((x) => x.score === null);
  return `Section ${a.class.sectionName} · ${a.class.subjectCode} · ${a.name} (out of ${a.maxMarks})\nEntered ${entered.length} of ${s.students.length}\n\n${entered.map((x) => `${suffix(x.usn)} ${x.name}: ${x.score}${x.corrected ? " (corrected)" : ""}`).join("\n") || "No marks entered yet."}${missing.length ? `\n\nNot entered: ${missing.map((x) => suffix(x.usn)).join(", ")}` : ""}`;
}

// ---------- records ----------

async function profileText(studentId: string) {
  const p = await studentProfile(studentId);
  const s = p.student;
  const att = p.attendance.subjects.map((x) => `${x.subjectCode}: ${x.percent === null ? "n/a" : `${x.percent}%`} (${x.present}/${x.present + x.absent})${x.unmarked ? `, ${x.unmarked} unmarked` : ""}`);
  const marks = p.marks.map((m) => `${m.subjectCode} ${m.name}: ${m.score === null ? "not entered" : `${m.score}/${m.maxMarks}`}${m.corrected ? " (corrected)" : ""}`);
  const o = p.attendance.overall;
  return `${s.name}\n${s.usn} · Section ${s.sectionName} · ${s.yearLabel}${s.active ? "" : " · inactive"}\n\nAttendance overall: ${o.percent === null ? "no classes recorded" : `${o.percent}% (${o.present}/${o.present + o.absent})`}\n${att.join("\n")}\n\nMarks:\n${marks.join("\n") || "No assessments yet."}\n\nFor the full record, request an Excel report from the main menu (4).`;
}

// ---------- reports ----------

function reportSummary(r: Partial<ReportRequest>, names: { scope: string; subject: string }) {
  const dates = r.type === "marks" ? "" : `\nDates: ${r.from || r.to ? `${r.from ? formatDate(r.from) : "start"} to ${r.to ? formatDate(r.to) : "today"}` : "all dates"}`;
  return `📊 *Report request*\nType: ${TYPE_LABEL[r.type!]}\nFor: ${names.scope}\nSubjects: ${names.subject}${dates}`;
}

async function reportNames(r: Partial<ReportRequest>) {
  let scope = "All sections";
  if (r.scope === "section") scope = `Section ${(await db.query.sections.findFirst({ where: eq(sections.id, r.sectionId!) }))?.name}`;
  if (r.scope === "student") { const p = await studentProfile(r.studentId!); scope = `${p.student.usn} ${p.student.name}`; }
  const subject = r.subjectId ? (await db.query.subjects.findFirst({ where: eq(subjects.id, r.subjectId) }))?.code ?? "" : "All subjects";
  return { scope, subject };
}

async function askReportSubject(data: Data): Promise<Out> {
  const setup = await getSetup();
  const r = data.report!;
  const sectionId = r.scope === "section" ? r.sectionId : r.scope === "student" ? (await studentProfile(r.studentId!)).student.sectionId : undefined;
  const list = sectionId ? setup.sections.find((s) => s.id === sectionId)?.subjects ?? [] : setup.subjects;
  return ask("report_subject", data, "📚 *Which subjects?*", [{ title: "📚 All subjects", value: "all" }, ...list.map((s) => ({ title: s.name, description: s.code, value: s.id }))], BACK);
}

async function reportConfirm(data: Data): Promise<Out> {
  return ask("report_confirmation", data, reportSummary(data.report!, await reportNames(data.report!)), [
    { title: "✅ Send it", value: "confirm" }, { title: "✏️ Edit", value: "edit" }, { title: "✖️ Cancel", value: "cancel" },
  ]);
}

// ---------- one-shot structured messages ----------

async function oneShot(me: Faculty, data: Data, text: string): Promise<Out | null> {
  const field = (name: string) => text.match(new RegExp(`^\\s*${name}\\s*[:\\-]\\s*(.+)$`, "im"))?.[1].trim();
  const sectionName = field("section");
  const subjectName = field("subject");
  if (!sectionName || !subjectName) return null;
  const setup = await getSetup();
  const sec = setup.sections.find((s) => s.name.toLowerCase() === sectionName.replace(/^section\s+/i, "").toLowerCase());
  if (!sec) return main(data, [say(`Section "${sectionName}" was not found. Nothing was saved.`)]);
  const sub = sec.subjects.find((s) => s.code.toLowerCase() === subjectName.toLowerCase() || s.name.toLowerCase() === subjectName.toLowerCase());
  if (!sub) return main(data, [say(`Subject "${subjectName}" is not assigned to Section ${sec.name}. Nothing was saved.`)]);
  const base: Data = { ...fresh(data), sectionId: sec.id, sectionSubjectId: sub.sectionSubjectId };
  const assessmentName = field("assessment");
  if (assessmentName) {
    const list = await listAssessments({ sectionSubjectId: sub.sectionSubjectId });
    const a = list.find((x) => x.name.toLowerCase() === assessmentName.toLowerCase()) ?? list.find((x) => CATEGORIES[x.category].toLowerCase() === assessmentName.toLowerCase());
    if (!a) return main(data, [say(`Assessment "${assessmentName}" was not found for ${sub.code}. Create it first from Academic Marks.`)]);
    const body = text.split(/\r?\n/).filter((l) => !/^\s*(section|subject|assessment)\s*[:\-]/i.test(l)).join("\n");
    return marksPreview(me, { ...base, flow: "marks_enter", assessmentId: a.id }, body);
  }
  const lists = parseLabeled(text);
  if (!lists) return null;
  const dateText = field("date");
  const date = dateText ? parseDate(dateText) : today();
  if (!date) return main(data, [say(`"${dateText}" is not a date I can read. Use DD-MM-YYYY. Nothing was saved.`)]);
  const method: Method = lists.present.length && lists.absent.length ? "both" : lists.present.length ? "present" : "absent";
  return runPreview(me, { ...base, flow: "mark", date, slot: field("class") ?? "", method, ...lists });
}

async function marksPreview(me: Faculty, data: Data, text: string): Promise<Out> {
  let p: MarksPreview;
  try {
    p = await previewMarks(actorOf(me), { assessmentId: data.assessmentId!, text });
  } catch (e) {
    if (e instanceof AppError && e.status < 500) return marksMenu(data, [say(`Nothing was saved. ${e.message}`)]);
    throw e;
  }
  const msg = say(marksText(p));
  if (!p.canConfirm) return { step: "awaiting_input", data: { ...data, flow: "marks_enter" }, messages: [msg, say("There is nothing new to save. Send the marks again, one per line like 006 - 18, or MENU.")] };
  return ask("awaiting_confirmation", { ...data, flow: "marks_enter", opId: p.operationId! }, "Save these marks?", SAVE(), undefined, [msg]);
}

// ---------- the dispatcher ----------

export async function respond(me: Faculty, state: State, input: Input): Promise<Out> {
  const { step } = state;
  const data = { ...state.data };
  const text = (input.text ?? "").trim();
  const word = (input.replyId ?? text).toLowerCase();

  if (input.mediaId) {
    const d: Data = { ...fresh(data), flow: "upload", mediaId: input.mediaId };
    // A photo sent once the class is chosen (attendance method, list entry or review) is read for that class.
    const classChosen = data.sectionSubjectId && data.date && (data.flow === "mark" || data.flow === "upload")
      && (step === "awaiting_image" || ((step === "awaiting_input" || step === "awaiting_review") && data.slot !== undefined));
    if (classChosen) {
      if (data.opId) await cancelOperation(actorOf(me), data.opId);
      return readImage(me, { ...data, flow: "upload", mediaId: input.mediaId, opId: undefined });
    }
    return askSection(d, "upload", "📷 *Photo received.* Which section is this sheet for?");
  }
  if (["hi", "hello", "menu", "start", "home", "main menu"].includes(word)) {
    if (data.opId) await cancelOperation(actorOf(me), data.opId);
    return main(data);
  }
  if (["password", "reset password", "forgot password"].includes(word)) {
    const { code, minutes } = await createResetCode(me.id);
    return { step, data, messages: [say(`Your OrByte password reset code is ${code}\n\nOn the sign-in page, choose "Forgot password?", then enter your email, this code and a new password. It works once, for ${minutes} minutes.\n\nNever share this code. If you did not ask for it, ignore this message.`)] };
  }
  if (word === "cancel") {
    if (data.opId) await cancelOperation(actorOf(me), data.opId);
    return main(data, [say("✖️ Cancelled. Nothing was saved.")]);
  }
  if (word === "help") return main(data, [say(HELP)]);
  if (/^\s*section\s*[:\-]/im.test(text)) {
    const r = await oneShot(me, data, text);
    if (r) return r;
  }
  if (word === "0" || word === "back") {
    if (data.opId) await cancelOperation(actorOf(me), data.opId);
    const inAttendance = data.flow && ["view", "edit", "summary", "status"].includes(data.flow);
    const inMarks = data.flow === "marks_enter" || data.flow === "marks_review";
    if (inAttendance && step !== "attendance_menu") return attendanceMenu(data);
    if (inMarks && step !== "marks_menu") return marksMenu(data);
    return main(data);
  }

  const choice = picked(data, input);
  switch (step) {
    case "started": {
      if (choice === "mark") return askSection(fresh(data), "mark", "✅ *Mark attendance*\nWhich section?");
      if (choice === "attendance") return attendanceMenu(data);
      if (choice === "marks") return marksMenu(data);
      if (choice === "records") {
        return ask("awaiting_student", { ...fresh(data), flow: "record" }, "🎓 *Student record*\nSend the full USN (e.g. 3BR25AI006), or pick a section to use the last 3 digits:",
          (await getSetup()).sections.map((s) => ({ title: `Section ${s.name}`, value: s.id })), BACK);
      }
      if (choice === "reports") return ask("report_type", { ...fresh(data), flow: "report", report: {} }, "📊 *Which report?*", REPORT_TYPES);
      if (choice === "help") return main(data, [say(HELP)]);
      return main(data, [say("🤔 Sorry, I didn't understand that.")]);
    }
    case "attendance_menu": {
      if (!choice) return attendanceMenu(data, [say("Please reply with a number from the menu.")]);
      return askSection({ ...fresh(data) }, choice as Flow, `*${ATTENDANCE.find((a) => a.value === choice)?.title ?? ""}*\nWhich section?`);
    }
    case "marks_menu": {
      if (!choice) return marksMenu(data, [say("Please reply with a number from the menu.")]);
      return askSection(fresh(data), choice === "enter" ? "marks_enter" : "marks_review", choice === "enter" ? "📝 *Enter marks*\nWhich section?" : "👀 *Review marks*\nWhich section?");
    }
    case "awaiting_section": {
      if (!choice) return askSection(data, data.flow!, "Please choose a section by its number.");
      if (data.flow === "report") {
        const d = { ...data, report: { ...data.report, sectionId: choice } };
        return askReportSubject(d);
      }
      // Mark attendance starts from today's timetable; "Class not held" asks for the date first.
      if (data.flow === "mark" || data.flow === "upload") return askClass({ ...data, sectionId: choice, date: today(), sectionSubjectId: undefined, timetableEntryId: undefined });
      if (data.flow === "status") return askDate({ ...data, sectionId: choice, sectionSubjectId: undefined, timetableEntryId: undefined });
      return askSubject({ ...data, sectionId: choice });
    }
    case "awaiting_subject": {
      if (!choice) return askSubject(data);
      const d = { ...data, sectionSubjectId: choice, last: { sectionId: data.sectionId, sectionSubjectId: choice } };
      if (data.flow === "summary") return summary(d);
      if (data.flow === "marks_enter" || data.flow === "marks_review") return askAssessment(d);
      if (data.flow === "status" && data.date) return askHeld({ ...d, slot: undefined, timetableEntryId: undefined });
      if ((data.flow === "mark" || data.flow === "upload") && data.date) return afterDate(me, { ...d, slot: undefined, timetableEntryId: undefined });
      return askDate({ ...d, slot: undefined });
    }
    case "awaiting_session": {
      const date = choice ? parseDate(choice) : parseDate(text);
      if (!date) return askDate(data);
      if (date > today()) return { ...(await askDate(data)), messages: [say("That date is in the future. Choose today or an earlier date.")] };
      if ((data.flow === "mark" || data.flow === "upload" || data.flow === "status") && !data.sectionSubjectId) return askClass({ ...data, date });
      return afterDate(me, { ...data, date, slot: undefined });
    }
    case "awaiting_class": {
      if (choice === "other") return askSubject({ ...data, timetableEntryId: undefined });
      if (choice === "date") return askDate({ ...data, sectionSubjectId: undefined, timetableEntryId: undefined });
      if (!choice?.startsWith("t:")) return askClass(data, [say("Please tap a class from the list.")]);
      const [entryId, sectionSubjectId] = choice.slice(2).split("|");
      const period = (await daySchedule(data.date!, data.sectionId)).periods.find((p) => p.entryId === entryId);
      if (!period) return askClass(data, [say("That class is no longer in the timetable. Please choose again.")]);
      const chosen = { ...data, sectionSubjectId, timetableEntryId: entryId, slot: period.slot, last: { sectionId: data.sectionId, sectionSubjectId } };
      // Picking a class to record means it was held; "Class not held" asks instead.
      return data.flow === "status" ? askHeld(chosen) : afterDate(me, chosen);
    }
    case "awaiting_held": {
      if (choice === "held") return afterDate(me, { ...data, flow: "mark" });
      if (choice === "rescheduled") return { step: "awaiting_reschedule", data: { ...data, choices: [] }, messages: [say("🔁 Send the new date, and the time if you know it:\n12-09-2026\n12-09-2026 10:45-11:35")] };
      if (choice === "cancelled") {
        await setClassStatus(actorOf(me), { sectionSubjectId: data.sectionSubjectId!, date: data.date!, timetableEntryId: data.timetableEntryId }, "cancelled");
        const info = await classInfo(data.sectionSubjectId!);
        return attendanceMenu(data, [say(`🚫 Recorded: *${label(info, data)}* was cancelled. It is not counted in attendance.`)]);
      }
      return askHeld(data);
    }
    case "awaiting_reschedule": {
      const to = parseReschedule(text);
      if (!to) return { step: "awaiting_reschedule", data, messages: [say("I couldn't read that date. Send it as DD-MM-YYYY, optionally followed by the time, for example 12-09-2026 10:45-11:35")] };
      try {
        await setClassStatus(actorOf(me), { sectionSubjectId: data.sectionSubjectId!, date: data.date!, timetableEntryId: data.timetableEntryId, rescheduledTo: to }, "rescheduled");
      } catch (e) {
        if (e instanceof AppError && e.status < 500) return { step: "awaiting_reschedule", data, messages: [say(e.message)] };
        throw e;
      }
      const info = await classInfo(data.sectionSubjectId!);
      return attendanceMenu(data, [say(`🔁 Recorded: *${label(info, data)}* was rescheduled to ${formatDate(to.slice(0, 10))}${to.length > 10 ? ` ${to.slice(11)}` : ""}. It is not counted on ${formatDate(data.date!)}. Record attendance on the day it is held.`)]);
    }
    case "awaiting_slot": {
      if (choice === "new") return { step: "awaiting_slot", data: { ...data, choices: [] }, messages: [say("➕ Send a short name for this other class, e.g. P5 or Lab.")] };
      if (choice?.startsWith("s:")) return afterDate(me, { ...data, slot: choice.slice(2) });
      const slot = text.slice(0, 20);
      if (!slot || data.choices?.length) return afterDate(me, { ...data, slot: undefined });
      const taken = (await sessionsOn(data.sectionSubjectId!, data.date!)).some((s) => s.slot.toLowerCase() === slot.toLowerCase());
      if (taken) return { step: "awaiting_slot", data, messages: [say(`A class labelled "${slot}" already exists that day. Send a different label.`)] };
      return afterDate(me, { ...data, slot });
    }
    case "awaiting_image":
      return { step, data, messages: [say("📷 Please send the attendance sheet as a photo, or MENU to stop.")] };
    case "awaiting_input": {
      if (data.flow === "marks_enter") return marksPreview(me, data, text);
      if (data.flow === "upload") {
        const next = await applyCorrections(data, text);
        if (!next) return { step, data, messages: [say(correctionHelp)] };
        return runPreview(me, next);
      }
      if (data.flow === "edit") {
        const lists = parseLabeled(text);
        if (!lists) return { step, data, messages: [say(CHANGES)] };
        return runPreview(me, { ...data, ...lists, unlisted: "leave" });
      }
      const entry = readEntry(data, text);
      if (!entry) return { step, data, messages: [say(ENTRY)] };
      return runPreview(me, entry);
    }
    case "awaiting_review": {
      if (choice === "cancel") return main(data, [say("✖️ Cancelled. Nothing was saved.")]);
      if (choice === "edit") {
        if (data.flow === "upload") return { step: "awaiting_input", data, messages: [say(correctionHelp)] };
        return { step: "awaiting_input", data: { ...data, present: [], absent: [], unlisted: undefined, gotPresent: undefined }, messages: [say(ENTRY)] };
      }
      if (choice === "present" || choice === "absent" || choice === "leave") return runPreview(me, { ...data, unlisted: choice });
      return { step, data, messages: [say("Please tap one of the options above.")] };
    }
    case "awaiting_confirmation": {
      if (choice === "confirm") {
        return confirm(me, data, (d, m) => (d.flow === "marks_enter" ? marksMenu(d, m) : main(d, m)));
      }
      if (choice === "cancel") {
        await cancelOperation(actorOf(me), data.opId!);
        return main(data, [say("✖️ Cancelled. Nothing was saved.")]);
      }
      if (choice === "edit") {
        await cancelOperation(actorOf(me), data.opId!);
        const d = { ...data, opId: undefined };
        if (d.flow === "marks_enter") return { step: "awaiting_input", data: d, messages: [say("Send the marks again, one per line like 006 - 18.")] };
        if (d.flow === "upload") return { step: "awaiting_input", data: d, messages: [say(correctionHelp)] };
        if (d.flow === "edit") return { step: "awaiting_input", data: d, messages: [say(CHANGES)] };
        return { step: "awaiting_input", data: { ...d, present: [], absent: [], unlisted: undefined, gotPresent: undefined }, messages: [say(ENTRY)] };
      }
      return { step, data, messages: [say("Tap ✅ Save, ✏️ Edit or ✖️ Cancel. Nothing is saved yet.")] };
    }
    case "awaiting_assessment": {
      if (choice === "new") {
        return ask("awaiting_category", data, "Which category?", Object.entries(CATEGORIES).map(([k, v]) => ({ title: v, value: k })), BACK);
      }
      if (!choice) return askAssessment(data);
      if (data.flow === "marks_review") return marksMenu(data, [say(await sheetText(choice))]);
      const a = (await listAssessments({ sectionSubjectId: data.sectionSubjectId })).find((x) => x.id === choice)!;
      return { step: "awaiting_input", data: { ...data, assessmentId: choice }, messages: [say(`${a.name} (out of ${a.maxMarks}). Send marks one per line, for example:\n006 - 18\n012 - 20`)] };
    }
    case "awaiting_category": {
      if (!choice) return ask("awaiting_category", data, "Which category?", Object.entries(CATEGORIES).map(([k, v]) => ({ title: v, value: k })), BACK);
      return { step: "awaiting_max", data: { ...data, choices: [], assessmentId: undefined, category: choice as Category }, messages: [say(`What are the maximum marks for ${CATEGORIES[choice as Category]}? Send a number, for example 20.`)] };
    }
    case "awaiting_max": {
      const maxMarks = Number(text);
      const category = data.category!;
      if (!/^\d+(\.\d{1,2})?$/.test(text) || !(maxMarks > 0)) return { step, data, messages: [say("Send the maximum marks as a number, for example 20.")] };
      const existing = (await listAssessments({ sectionSubjectId: data.sectionSubjectId })).filter((a) => a.category === category);
      const name = existing.length ? `${CATEGORIES[category]} (${existing.length + 1})` : CATEGORIES[category];
      try {
        const a = await createAssessment(actorOf(me), { sectionSubjectId: data.sectionSubjectId!, category, name, maxMarks });
        return { step: "awaiting_input", data: { ...data, assessmentId: a.id }, messages: [say(`Created ${a.name} (out of ${a.maxMarks}). Send marks one per line, for example:\n006 - 18\n012 - 20`)] };
      } catch (e) {
        if (e instanceof AppError && e.status < 500) return { step, data, messages: [say(e.message)] };
        throw e;
      }
    }
    case "awaiting_student": {
      if (choice) return { step, data: { ...data, sectionId: choice, choices: [] }, messages: [say("Now send the last three digits of the USN (for example 006), or a full USN.")] };
      if (!text) return { step, data, messages: [say("Send a USN.")] };
      const found = await findStudent(text, data.sectionId);
      if ("problem" in found) return { step, data, messages: [say(`${found.problem}\nTry again, or MENU.`)] };
      return main(data, [say(await profileText(found.student.id))]);
    }
    case "report_type": {
      if (!choice) return { step, data, messages: [say("Reply 1 for Attendance, 2 for Marks or 3 for Complete.")] };
      return ask("report_scope", { ...data, report: { type: choice as ReportRequest["type"] } }, "👥 *For whom?*", [
        { title: "🎓 One student", value: "student" }, { title: "🏫 One section", value: "section" }, { title: "🌐 All sections", value: "all" },
      ]);
    }
    case "report_scope": {
      const r = { ...data.report, scope: choice as ReportRequest["scope"] };
      if (choice === "student") return { step: "awaiting_report_student", data: { ...data, report: r, choices: [] }, messages: [say(`Send the student's full USN${data.last?.sectionId ? ", or the last three digits for a student in the section you used last" : ""}.`)] };
      if (choice === "section") return askSection({ ...data, report: r }, "report");
      if (choice === "all") return askReportSubject({ ...data, report: r });
      return { step, data, messages: [say("Reply 1 for one student, 2 for one section or 3 for all sections.")] };
    }
    case "awaiting_report_student": {
      const found = await findStudent(text, data.last?.sectionId);
      if ("problem" in found) return { step, data, messages: [say(`${found.problem}\nTry again, or MENU.`)] };
      return askReportSubject({ ...data, report: { ...data.report, studentId: found.student.id } });
    }
    case "report_subject": {
      if (!choice) return askReportSubject(data);
      const r = { ...data.report, subjectId: choice === "all" ? undefined : choice };
      if (r.type === "marks") return reportConfirm({ ...data, report: r });
      return ask("report_dates", { ...data, report: r }, "📅 *Which dates?*", [{ title: "📅 All dates", value: "all" }], "Or send a range like 01-08-2026 to 30-11-2026.");
    }
    case "report_dates": {
      if (choice === "all") return reportConfirm({ ...data, report: { ...data.report, from: undefined, to: undefined } });
      const m = text.match(/^(\S+)\s*(?:to|-|–)\s*(\S+)$/i);
      const from = m && parseDate(m[1]);
      const to = m && parseDate(m[2]);
      if (!from || !to || from > to) return { step, data, messages: [say("Send a range like 01-08-2026 to 30-11-2026, or reply 1 for all dates.")] };
      return reportConfirm({ ...data, report: { ...data.report, from, to } });
    }
    case "report_confirmation": {
      if (choice === "confirm") {
        try {
          await createReport({ facultyId: me.id, source: "whatsapp_text" }, data.report as ReportRequest);
        } catch (e) {
          return main(data, [say(`The report could not be requested. ${e instanceof Error ? e.message : ""}`)]);
        }
        return { ...main(data, [say("📊 Your report is being prepared. The Excel file will arrive here shortly.")]), reportQueued: true };
      }
      if (choice === "edit") return ask("report_type", { ...fresh(data), flow: "report", report: {} }, "📊 *Which report?*", REPORT_TYPES);
      if (choice === "cancel") return main(data, [say("✖️ Cancelled. No report was requested.")]);
      return { step, data, messages: [say("Tap ✅ Send it, ✏️ Edit or ✖️ Cancel.")] };
    }
    default:
      return main(data);
  }
}
