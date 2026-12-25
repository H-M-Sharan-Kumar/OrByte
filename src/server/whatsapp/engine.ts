/**
 * WhatsApp conversation: one faculty, one state per number. Every academic read and write goes through the
 * same services the website uses; this file only turns messages into service calls and replies.
 * States (step): started, attendance_menu, marks_menu, awaiting_section, awaiting_subject, awaiting_session,
 * awaiting_class (timetable), awaiting_held, awaiting_reschedule, awaiting_slot, awaiting_method, awaiting_input, awaiting_image, awaiting_review, awaiting_confirmation,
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

type Flow = "mark" | "view" | "edit" | "upload" | "summary" | "marks_enter" | "marks_review" | "record" | "report";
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

/** Numbered menu. Always readable as text; also sent as buttons (≤3) or a list (≤10) when it fits. */
function menu(prompt: string, items: { title: string; description?: string; value: string }[], footer?: string) {
  const choices: Choice[] = items.map((it, i) => ({ n: String(i + 1), v: it.value, t: it.title }));
  const body = `${prompt}\n\n${items.map((it, i) => `${i + 1}. ${it.title}${it.description ? ` (${it.description})` : ""}`).join("\n")}${footer ? `\n\n${footer}` : ""}`;
  const options: Option[] = items.map((it, i) => ({ id: String(i + 1), title: cut(`${i + 1}. ${it.title}`, items.length <= 3 ? 20 : 24), description: it.description ? cut(it.description, 72) : undefined }));
  let message: OutboundMessage;
  if (body.length > 1024) message = say(body);
  else if (items.length <= 3) message = { kind: "buttons", text: body, options };
  else if (items.length <= 10) message = { kind: "list", text: body, button: "Choose", options };
  else message = say(body);
  return { message, choices };
}

function picked(data: Data, input: Input): string | null {
  const token = (input.replyId ?? input.text).trim().toLowerCase().replace(/\.$/, "");
  const c = data.choices?.find((c) => c.n === token || c.t.toLowerCase() === token);
  return c?.v ?? null;
}

function ask(step: string, data: Data, prompt: string, items: { title: string; description?: string; value: string }[], footer?: string, before: OutboundMessage[] = []): Out {
  const m = menu(prompt, items, footer);
  return { step, data: { ...data, choices: m.choices }, messages: [...before, m.message] };
}

const BACK = "Reply 0 to go back, or MENU for the main menu.";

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
  { title: "Student Attendance", value: "attendance" }, { title: "Academic Marks", value: "marks" },
  { title: "Student Records", value: "records" }, { title: "Excel Reports", value: "reports" }, { title: "Help", value: "help" },
];
const ATTENDANCE = [
  { title: "Mark Attendance", value: "mark" }, { title: "View Attendance", value: "view" }, { title: "Edit Attendance", value: "edit" },
  { title: "Upload Attendance Sheet", value: "upload" }, { title: "Attendance Summary", value: "summary" },
];
const METHODS = [
  { title: "Enter Present students", value: "present" }, { title: "Enter Absent students", value: "absent" },
  { title: "Enter both lists", value: "both" }, { title: "Upload sheet image", value: "image" },
];

const fresh = (data: Data): Data => ({ last: data.last });
const main = (data: Data, before: OutboundMessage[] = []) =>
  ask("started", fresh(data), "OrByte main menu. What would you like to do?", MAIN, "Reply with a number.\nPaper attendance sheet? Just send its photo here.", before);
const attendanceMenu = (data: Data, before: OutboundMessage[] = []) =>
  ask("attendance_menu", fresh(data), "Student Attendance", ATTENDANCE, "0. Back", before);
const marksMenu = (data: Data, before: OutboundMessage[] = []) =>
  ask("marks_menu", fresh(data), "Academic Marks", [{ title: "Enter marks", value: "enter" }, { title: "Review marks", value: "review" }], "0. Back", before);

const HELP = `OrByte help
- Send MENU at any time for the main menu, 0 to go back, CANCEL to stop (nothing unconfirmed is saved).
- Students are entered by the last three digits of their USN within the section you chose (for example 006), or by full USN.
- Nothing is saved until you reply Confirm on a preview.
- Forgot your website password? Send PASSWORD for a one-time reset code.
- Quick attendance in one message:
Section: A
Subject: <subject code>
Date: 25-12-2026
Absent: 006, 012
- Quick marks:
Section: A
Subject: <subject code>
Assessment: IA 1
006 - 18
007 - 20
- Send a photo of an attendance sheet at any time to read it; you will review it before anything is saved.`;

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
  return ask("awaiting_subject", data, `Section ${sec.name}: which subject?`, sec.subjects.map((s) => ({ title: s.code, description: s.name, value: s.sectionSubjectId })), BACK, before);
}

const askDate = (data: Data) =>
  ask("awaiting_session", data, "Which date?", [{ title: "Today", value: "today" }, { title: "Yesterday", value: "yesterday" }], "Or type the date as DD-MM-YYYY.");

const askMethod = async (data: Data) => {
  const info = await classInfo(data.sectionSubjectId!);
  return ask("awaiting_method", data, `${label(info, data)}\nHow would you like to enter attendance?`, METHODS, "0. Back");
};

const label = (info: { sectionName: string; subjectCode: string }, d: Data) =>
  `Section ${info.sectionName} · ${info.subjectCode} · ${formatDate(d.date!)}${d.slot ? ` (${d.slot})` : ""}`;

function inputPrompt(method: Method | "absent_second") {
  const who = method === "present" || method === "both" ? "PRESENT" : "ABSENT";
  const extra = method === "absent_second" ? ' Reply "none" if nobody was absent.' : "";
  return `Send the last three digits of the USNs of students who were ${who}, separated by commas or spaces (for example: 006, 012, 015). Full USNs also work.${extra}`;
}

// ---------- attendance ----------

const WHEN: Record<string, string> = { conducted: "already recorded", cancelled: "marked cancelled", rescheduled: "marked rescheduled", holiday: "holiday", scheduled: "not recorded yet", upcoming: "upcoming" };

/** The section's timetable for the date proposes the class; the faculty picks one (or another subject) and confirms it was held. */
async function askClass(data: Data, before: OutboundMessage[] = []): Promise<Out> {
  const day = await daySchedule(data.date!, data.sectionId);
  const items = day.periods.flatMap((p) => p.options.filter((o) => o.sectionSubjectId).map((o) => ({
    title: `${p.start}–${p.end} ${o.subjectCode}${o.group ? ` ${o.group}` : ""}`,
    description: `${o.subjectName} · ${WHEN[o.state] ?? o.state}${p.holiday ? " · holiday" : ""}`,
    value: `t:${p.entryId}|${o.sectionSubjectId}`,
  })));
  const sec = day.periods[0]?.sectionName;
  if (!items.length) {
    return askSubject({ ...data, timetableEntryId: undefined }, [...before, say(`No timetable classes are scheduled for this section on ${formatDate(data.date!)}. Choose the subject you taught.`)]);
  }
  return ask("awaiting_class", data, `Section ${sec} timetable for ${formatDate(data.date!)}. Which class are you recording?`,
    [...items, { title: "Another subject", description: "not in the timetable", value: "other" }], BACK, before);
}

async function askHeld(data: Data): Promise<Out> {
  const info = await classInfo(data.sectionSubjectId!);
  return ask("awaiting_held", data, `${label(info, data)}\nWas this class held?`, [
    { title: "Yes, record it", value: "held" }, { title: "It was cancelled", value: "cancelled" }, { title: "It was rescheduled", value: "rescheduled" },
  ], "0. Back");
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
      return ask("awaiting_slot", data, "More than one class was recorded that day. Which one?", sessions.map((s) => ({ title: name(s.slot), description: s.status === "cancelled" ? "cancelled" : undefined, value: `s:${s.slot}` })), BACK);
    }
    const slot = data.slot ?? sessions[0].slot;
    return data.flow === "view" ? showClass(data, slot) : startEdit(data, slot);
  }
  if (sessions.length && data.slot === undefined) {
    return ask("awaiting_slot", data, `Attendance already exists for ${label(info, data)}. Is this a correction, or another class on the same day?`,
      [...sessions.map((s) => ({ title: `Update ${name(s.slot)}`, value: `s:${s.slot}` })), { title: "Another class that day", value: "new" }], BACK);
  }
  const d = { ...data, slot: data.slot ?? "" };
  if (d.flow === "upload") return d.mediaId ? readImage(me, d) : { step: "awaiting_image", data: d, messages: [say(`${label(info, d)}\nNow send the photo of the attendance sheet.`)] };
  return askMethod(d);
}

async function showClass(data: Data, slot: string): Promise<Out> {
  const sheet = await classSheet({ sectionSubjectId: data.sectionSubjectId!, date: data.date!, slot });
  const by = (s: "present" | "absent" | null) => sheet.students.filter((x) => x.status === s);
  const list = (xs: { usn: string; name: string }[]) => (xs.length ? xs.map((x) => `${suffix(x.usn)} ${x.name}`).join("\n") : "none");
  const status = sheet.session?.status === "cancelled" ? "\nThis class is marked as cancelled and is not counted." : "";
  const text = `${label(sheet.class, { ...data, slot })}${status}\nPresent ${by("present").length} · Absent ${by("absent").length} · Unmarked ${by(null).length}\n\nAbsent:\n${list(by("absent"))}${by(null).length ? `\n\nUnmarked:\n${list(by(null))}` : ""}\n\nPresent:\n${by("present").map((x) => suffix(x.usn)).join(", ") || "none"}`;
  return attendanceMenu(data, [say(text)]);
}

async function startEdit(data: Data, slot: string): Promise<Out> {
  const shown = await showClass(data, slot);
  return {
    step: "awaiting_input", data: { ...fresh(data), flow: "edit", sectionId: data.sectionId, sectionSubjectId: data.sectionSubjectId, date: data.date, slot },
    messages: [shown.messages[0], say("Send the changes, for example:\nAbsent: 006, 012\nPresent: 015\nOnly the students you list will change.")],
  };
}

function previewText(p: AttendancePreview, fromPhoto: boolean) {
  const names = (xs: { usn: string; name: string }[], max = 40) =>
    xs.length > max ? `${xs.slice(0, max).map((x) => suffix(x.usn)).join(", ")} and ${xs.length - max} more` : xs.map((x) => `${suffix(x.usn)} ${x.name}`).join("\n");
  const lines = [
    fromPhoto ? "Read from your photo. Please check every entry. Nothing is saved until you confirm." : "Preview. Nothing is saved until you confirm.",
    label(p.class, { date: p.class.date, slot: p.class.slot }),
    `Present ${p.counts.present} · Absent ${p.counts.absent} · Unmarked ${p.counts.unmarked} (of ${p.counts.total})`,
  ];
  if (p.absent.length) lines.push(`\nAbsent:\n${names(p.absent)}`);
  if (p.counts.unmarked && p.unmarked.length <= 40) lines.push(`\nUnmarked:\n${names(p.unmarked)}`);
  if (p.corrections.length) lines.push(`\nChanges to saved attendance:\n${p.corrections.map((c) => `${suffix(c.usn)} ${c.name}: ${cap(c.from)} → ${cap(c.to)}`).join("\n")}`);
  if (p.filledUnlisted) lines.push(`\n${p.filledUnlisted.count} students you did not list are marked ${cap(p.filledUnlisted.status)}.`);
  const blocking = p.issues.filter((i) => i.blocking);
  const warnings = p.issues.filter((i) => !i.blocking);
  if (blocking.length) lines.push(`\nNeeds your attention:\n${blocking.map((i) => `- ${i.message}`).join("\n")}`);
  if (warnings.length) lines.push(`\nNote:\n${warnings.map((i) => `- ${i.message}`).join("\n")}`);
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
    return ask("awaiting_confirmation", { ...d, opId: p.operationId! }, "Save this attendance?", [
      { title: "Confirm", value: "confirm" }, { title: fromPhoto ? "Correct entries" : "Edit", value: "edit" }, { title: "Cancel", value: "cancel" },
    ], undefined, [text]);
  }
  const blocking = p.issues.some((i) => i.blocking);
  if (p.needsDecision && !blocking) {
    const n = p.needsDecision.unlistedCount;
    const options = data.method === "present" && !fromPhoto
      ? [{ title: `Mark other ${n} Absent`, value: "absent" }, { title: "Leave them unmarked", value: "leave" }]
      : data.method === "absent" && !fromPhoto
        ? [{ title: `Mark other ${n} Present`, value: "present" }, { title: "Leave them unmarked", value: "leave" }]
        : [{ title: `Mark other ${n} Present`, value: "present" }, { title: `Mark other ${n} Absent`, value: "absent" }, { title: "Leave them unmarked", value: "leave" }];
    return ask("awaiting_review", d, `${n} students in this section were not ${fromPhoto ? "found on the sheet" : "listed"}. How should they be recorded?`,
      [...options, { title: fromPhoto ? "Correct entries" : "Re-enter the list", value: "edit" }, { title: "Cancel", value: "cancel" }], undefined, [text]);
  }
  if (!blocking && !p.changedCount) return attendanceMenu(data, [text, say("Nothing to change: this already matches the saved attendance.")]);
  if (fromPhoto) return { step: "awaiting_input", data: d, messages: [text, say(correctionHelp)] };
  return { step: "awaiting_input", data: { ...d, present: [], absent: [], method: data.method }, messages: [text, say(`Please send the list again with corrections.\n${data.flow === "edit" ? "Use lines like Absent: 006 and Present: 015." : inputPrompt(data.method ?? "present")}`)] };
}

const correctionHelp = "Send corrections as lines like:\nPresent: 006, 010\nAbsent: 012\nThey replace what was read for those students. Entries from the photo that could not be matched to a student are dropped once you send corrections; anyone left out is checked against the roster before saving.";

async function readImage(me: Faculty, data: Data): Promise<Out> {
  const img = await getImage(data.mediaId!, me.id);
  const result = await readAttendanceSheet(img.data, img.mime);
  if (!result.ok) {
    const d = { ...data, flow: "mark" as Flow, mediaId: undefined };
    return ask("awaiting_method", d, `${result.message} Your photo has been kept. Please enter this attendance as text instead.`, METHODS.slice(0, 3), "0. Back");
  }
  const t = readingToTokens(result.reading);
  const notes = result.reading.sheetNotes ? [say(`About the sheet: ${result.reading.sheetNotes}`)] : [];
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
      ? `Saved. ${r.label}\nPresent ${r.present} · Absent ${r.absent} · Unmarked ${Math.max(0, r.total - r.present - r.absent)} (of ${r.total})${r.corrected ? `\n${r.corrected} corrections recorded.` : ""}`
      : `Saved ${r.saved} marks. ${r.label}${r.corrected ? `\n${r.corrected} corrections recorded.` : ""}`;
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
  return attendanceMenu(data, [say(`Attendance summary: Section ${info.sectionName} · ${info.subjectCode}\nClasses conducted: ${stats[0].conducted}\nClass overall: ${total.percent ?? "n/a"}%\n\n${lines.join("\n")}\n\nPercentages count only classes where the student was marked. Cancelled classes are excluded.`)]);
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
  const lines = [`Preview. Nothing is saved until you confirm.\nSection ${a.class.sectionName} · ${a.class.subjectCode} · ${a.name} (out of ${a.maxMarks})`];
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
  return `Report request\nType: ${TYPE_LABEL[r.type!]}\nFor: ${names.scope}\nSubjects: ${names.subject}${dates}`;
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
  return ask("report_subject", data, "Which subjects?", [{ title: "All subjects", value: "all" }, ...list.map((s) => ({ title: s.code, description: s.name, value: s.id }))], BACK);
}

async function reportConfirm(data: Data): Promise<Out> {
  return ask("report_confirmation", data, reportSummary(data.report!, await reportNames(data.report!)), [
    { title: "Confirm", value: "confirm" }, { title: "Edit", value: "edit" }, { title: "Cancel", value: "cancel" },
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
  return ask("awaiting_confirmation", { ...data, flow: "marks_enter", opId: p.operationId! }, "Save these marks?", [
    { title: "Confirm", value: "confirm" }, { title: "Edit", value: "edit" }, { title: "Cancel", value: "cancel" },
  ], undefined, [msg]);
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
      && (step === "awaiting_image" || ((step === "awaiting_method" || step === "awaiting_input" || step === "awaiting_review") && data.slot !== undefined));
    if (classChosen) {
      if (data.opId) await cancelOperation(actorOf(me), data.opId);
      return readImage(me, { ...data, flow: "upload", mediaId: input.mediaId, opId: undefined });
    }
    return askSection(d, "upload", "Photo received. Which section is this attendance sheet for?");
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
    return main(data, [say("Cancelled. Nothing was saved.")]);
  }
  if (word === "help") return main(data, [say(HELP)]);
  if (/^\s*section\s*[:\-]/im.test(text)) {
    const r = await oneShot(me, data, text);
    if (r) return r;
  }
  if (word === "0" || word === "back") {
    if (data.opId) await cancelOperation(actorOf(me), data.opId);
    const inAttendance = data.flow && ["mark", "view", "edit", "upload", "summary"].includes(data.flow);
    const inMarks = data.flow === "marks_enter" || data.flow === "marks_review";
    if (inAttendance && step !== "attendance_menu") return attendanceMenu(data);
    if (inMarks && step !== "marks_menu") return marksMenu(data);
    return main(data);
  }

  const choice = picked(data, input);
  switch (step) {
    case "started": {
      if (choice === "attendance") return attendanceMenu(data);
      if (choice === "marks") return marksMenu(data);
      if (choice === "records") {
        return ask("awaiting_student", { ...fresh(data), flow: "record" }, "Send the student's full USN (for example 3BR25AI006). To use only the last three digits, choose a section first:",
          (await getSetup()).sections.map((s) => ({ title: `Section ${s.name}`, value: s.id })), BACK);
      }
      if (choice === "reports") {
        return ask("report_type", { ...fresh(data), flow: "report", report: {} }, "Which report?", [
          { title: "Attendance", value: "attendance" }, { title: "Marks", value: "marks" }, { title: "Complete", value: "complete" },
        ]);
      }
      if (choice === "help") return main(data, [say(HELP)]);
      return main(data, [say("Sorry, I didn't understand that.")]);
    }
    case "attendance_menu": {
      if (!choice) return attendanceMenu(data, [say("Please reply with a number from the menu.")]);
      return askSection({ ...fresh(data) }, choice as Flow);
    }
    case "marks_menu": {
      if (!choice) return marksMenu(data, [say("Please reply with a number from the menu.")]);
      return askSection(fresh(data), choice === "enter" ? "marks_enter" : "marks_review");
    }
    case "awaiting_section": {
      if (!choice) return askSection(data, data.flow!, "Please choose a section by its number.");
      if (data.flow === "report") {
        const d = { ...data, report: { ...data.report, sectionId: choice } };
        return askReportSubject(d);
      }
      if (data.flow === "mark" || data.flow === "upload") return askDate({ ...data, sectionId: choice, sectionSubjectId: undefined, timetableEntryId: undefined });
      return askSubject({ ...data, sectionId: choice });
    }
    case "awaiting_subject": {
      if (!choice) return askSubject(data);
      const d = { ...data, sectionSubjectId: choice, last: { sectionId: data.sectionId, sectionSubjectId: choice } };
      if (data.flow === "summary") return summary(d);
      if (data.flow === "marks_enter" || data.flow === "marks_review") return askAssessment(d);
      if ((data.flow === "mark" || data.flow === "upload") && data.date) return afterDate(me, { ...d, slot: undefined, timetableEntryId: undefined });
      return askDate({ ...d, slot: undefined });
    }
    case "awaiting_session": {
      const date = choice ? parseDate(choice) : parseDate(text);
      if (!date) return askDate(data);
      if (date > today()) return { ...(await askDate(data)), messages: [say("That date is in the future. Choose today or an earlier date.")] };
      if ((data.flow === "mark" || data.flow === "upload") && !data.sectionSubjectId) return askClass({ ...data, date });
      return afterDate(me, { ...data, date, slot: undefined });
    }
    case "awaiting_class": {
      if (choice === "other") return askSubject({ ...data, timetableEntryId: undefined });
      if (!choice?.startsWith("t:")) return askClass(data, [say("Please choose a class by its number.")]);
      const [entryId, sectionSubjectId] = choice.slice(2).split("|");
      const period = (await daySchedule(data.date!, data.sectionId)).periods.find((p) => p.entryId === entryId);
      if (!period) return askClass(data, [say("That class is no longer in the timetable. Please choose again.")]);
      return askHeld({ ...data, sectionSubjectId, timetableEntryId: entryId, slot: period.slot, last: { sectionId: data.sectionId, sectionSubjectId } });
    }
    case "awaiting_held": {
      if (choice === "held") return afterDate(me, data);
      if (choice === "rescheduled") return { step: "awaiting_reschedule", data: { ...data, choices: [] }, messages: [say("Send the new date, and the time if you know it. For example: 12-09-2026 or 12-09-2026 10:45-11:35")] };
      if (choice === "cancelled") {
        await setClassStatus(actorOf(me), { sectionSubjectId: data.sectionSubjectId!, date: data.date!, timetableEntryId: data.timetableEntryId }, "cancelled");
        const info = await classInfo(data.sectionSubjectId!);
        return attendanceMenu(data, [say(`Recorded: ${label(info, data)} was cancelled. It is not counted in attendance.`)]);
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
      return attendanceMenu(data, [say(`Recorded: ${label(info, data)} was rescheduled to ${formatDate(to.slice(0, 10))}${to.length > 10 ? ` ${to.slice(11)}` : ""}. It is not counted on ${formatDate(data.date!)}. Record attendance on the day it is held.`)]);
    }
    case "awaiting_slot": {
      if (choice === "new") return { step: "awaiting_slot", data: { ...data, choices: [] }, messages: [say("Send a short label for this other class, for example P5 or Lab.")] };
      if (choice?.startsWith("s:")) return afterDate(me, { ...data, slot: choice.slice(2) });
      const slot = text.slice(0, 20);
      if (!slot || data.choices?.length) return afterDate(me, { ...data, slot: undefined });
      const taken = (await sessionsOn(data.sectionSubjectId!, data.date!)).some((s) => s.slot.toLowerCase() === slot.toLowerCase());
      if (taken) return { step: "awaiting_slot", data, messages: [say(`A class labelled "${slot}" already exists that day. Send a different label.`)] };
      return afterDate(me, { ...data, slot });
    }
    case "awaiting_method": {
      if (!choice) return askMethod(data);
      if (choice === "image") return { step: "awaiting_image", data: { ...data, flow: "upload" }, messages: [say("Send the photo of the attendance sheet.")] };
      return { step: "awaiting_input", data: { ...data, method: choice as Method, present: [], absent: [], gotPresent: undefined }, messages: [say(inputPrompt(choice as Method))] };
    }
    case "awaiting_image":
      return { step, data, messages: [say("Please send the attendance sheet as a photo, or MENU to stop.")] };
    case "awaiting_input": {
      if (data.flow === "marks_enter") return marksPreview(me, data, text);
      if (data.flow === "upload") {
        const next = await applyCorrections(data, text);
        if (!next) return { step, data, messages: [say(correctionHelp)] };
        return runPreview(me, next);
      }
      if (data.flow === "edit") {
        const lists = parseLabeled(text);
        if (!lists) return { step, data, messages: [say("Send the changes as lines like:\nAbsent: 006, 012\nPresent: 015")] };
        return runPreview(me, { ...data, ...lists, unlisted: "leave" });
      }
      const list = tokens(text);
      if (data.method === "both" && !data.gotPresent) {
        return { step, data: { ...data, present: list, gotPresent: true }, messages: [say(inputPrompt("absent_second"))] };
      }
      if (!list.length && data.method !== "both") return { step, data, messages: [say(inputPrompt(data.method ?? "present"))] };
      const d = data.method === "present" ? { ...data, present: list } : data.method === "absent" ? { ...data, absent: list } : { ...data, absent: list };
      return runPreview(me, { ...d, unlisted: undefined });
    }
    case "awaiting_review": {
      if (choice === "cancel") return main(data, [say("Cancelled. Nothing was saved.")]);
      if (choice === "edit") {
        if (data.flow === "upload") return { step: "awaiting_input", data, messages: [say(correctionHelp)] };
        return { step: "awaiting_input", data: { ...data, present: [], absent: [], unlisted: undefined, gotPresent: undefined }, messages: [say(inputPrompt(data.method ?? "present"))] };
      }
      if (choice === "present" || choice === "absent" || choice === "leave") return runPreview(me, { ...data, unlisted: choice });
      return { step, data, messages: [say("Please reply with one of the numbers above.")] };
    }
    case "awaiting_confirmation": {
      if (choice === "confirm") {
        return confirm(me, data, (d, m) => (d.flow === "marks_enter" ? marksMenu(d, m) : attendanceMenu(d, m)));
      }
      if (choice === "cancel") {
        await cancelOperation(actorOf(me), data.opId!);
        return main(data, [say("Cancelled. Nothing was saved.")]);
      }
      if (choice === "edit") {
        await cancelOperation(actorOf(me), data.opId!);
        const d = { ...data, opId: undefined };
        if (d.flow === "marks_enter") return { step: "awaiting_input", data: d, messages: [say("Send the marks again, one per line like 006 - 18.")] };
        if (d.flow === "upload") return { step: "awaiting_input", data: d, messages: [say(correctionHelp)] };
        if (d.flow === "edit") return { step: "awaiting_input", data: d, messages: [say("Send the changes as lines like:\nAbsent: 006, 012\nPresent: 015")] };
        return { step: "awaiting_input", data: { ...d, present: [], absent: [], unlisted: undefined, gotPresent: undefined }, messages: [say(inputPrompt(d.method ?? "present"))] };
      }
      return { step, data, messages: [say("Reply 1 to confirm, 2 to edit or 3 to cancel. Nothing has been saved yet.")] };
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
      return ask("report_scope", { ...data, report: { type: choice as ReportRequest["type"] } }, "For whom?", [
        { title: "One student", value: "student" }, { title: "One section", value: "section" }, { title: "All sections", value: "all" },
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
      return ask("report_dates", { ...data, report: r }, "Which dates?", [{ title: "All dates", value: "all" }], "Or send a range like 01-08-2026 to 30-11-2026.");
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
        return { ...main(data, [say("Your report is being prepared. It will be sent here as an Excel file shortly.")]), reportQueued: true };
      }
      if (choice === "edit") return ask("report_type", { ...fresh(data), flow: "report", report: {} }, "Which report?", [
        { title: "Attendance", value: "attendance" }, { title: "Marks", value: "marks" }, { title: "Complete", value: "complete" },
      ]);
      if (choice === "cancel") return main(data, [say("Cancelled. No report was requested.")]);
      return { step, data, messages: [say("Reply 1 to confirm, 2 to edit or 3 to cancel.")] };
    }
    default:
      return main(data);
  }
}
