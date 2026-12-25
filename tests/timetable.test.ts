import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { classSessions, timetableEntries, timetables } from "@/db/schema";
import { attendanceStats, previewAttendance, setClassStatus } from "@/server/attendance";
import { confirmOperation } from "@/server/operations";
import {
  addHoliday, checkEntries, daySchedule, importTimetable, parseTimetableMarkdown, previewTimetableImport, publishDraft, reviseTimetable,
  saveDraftEntries, timetableDetail, weekTimetable,
} from "@/server/timetable";
import { respond } from "@/server/whatsapp/engine";
import { world } from "./fixtures";

/** Synthetic timetable in the same layout as the supplied transcription. Not institutional data. */
const MD = `- Academic year: 2026–2027.
- Semester: III (Odd Semester).
- Effective from (W.E.F.): 07-09-2026.

# Section A — Semester III A
- Classroom: Room 1

| Day | 09:00–09:50 | 09:50–12:25 (including scheduled short break) | 13:15–14:05 | 14:05–14:55 |
|---|---|---|---|---|
| Monday | Test Subject | Lab One (A1) / Lab Two (A2) | CP | — |
| Tuesday | Test Subject | Test Subject (09:50–10:40); Test Subject (10:45–11:35) | — | — |
| Saturday | No entry shown | — | — | — |

### Section A subject and staff reference (as printed)

| Subject code | Subject | Staff |
|---|---|---|
| TST101 | Test Subject | Dr. One |
| TST102L | Lab One | Mr. Two |
| TST103L | Lab Two | Ms. Three |
| — | CP | Dr. One |

# Section B — Semester III B
- Classroom: Room 2

| Day | 09:00–09:50 |
|---|---|
| Monday | Test Subject |

### Section B subject and staff reference (as printed)

| Subject code | Subject | Staff |
|---|---|---|
| TST101 | Test Subject | Dr. One |
`;
const MONDAY = "2026-12-07";
const TUESDAY = "2026-12-08";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => { w = await world(); });

async function imported() {
  const p = await previewTimetableImport(MD);
  await importTimetable(w.actor, MD, p.hash);
  const day = await daySchedule(MONDAY, w.sectionA.id);
  const first = day.periods.find((x) => x.start === "09:00")!;
  return { p, day, first };
}

describe("timetable import", () => {
  it("keeps the print as-is and flags lab rotations, merged cells and Saturdays for verification", () => {
    const t = parseTimetableMarkdown(MD);
    expect(t).toMatchObject({ yearLabel: "2026-27", semester: "III", effectiveFrom: "2026-09-07", problems: [] });
    const a = t.sections[0];
    expect(a.notes).toEqual(["Saturday: no classes printed."]);
    expect(a.entries.filter((e) => e.day === 6)).toHaveLength(0);
    const lab = a.entries.find((e) => e.kind === "lab_rotation")!;
    expect(lab).toMatchObject({ start: "09:50", end: "12:25", needsReview: true, options: [{ subjectCode: "TST102L", group: "A1" }, { subjectCode: "TST103L", group: "A2" }] });
    expect(a.entries.find((e) => e.label === "CP")).toMatchObject({ kind: "activity", options: [], end: "14:05", needsReview: true });
    expect(a.entries.filter((e) => e.day === 2).map((e) => `${e.start}-${e.end}`)).toEqual(["09:00-09:50", "09:50-10:40", "10:45-11:35"]);
  });

  it("previews before saving, creates what is missing, and refuses a second import for the same date", async () => {
    const p = await previewTimetableImport(MD);
    expect(p.canImport).toBe(true);
    expect(p.create).toMatchObject({ year: null, sections: [], subjects: [{ code: "TST102L" }, { code: "TST103L" }] });
    expect(p.issues.some((i) => i.severity === "warning" && /Dr\. One/.test(i.message))).toBe(true); // same person, two sections, same time
    expect(await db.select().from(timetables)).toHaveLength(0);

    await expect(importTimetable(w.actor, MD.replace("07-09-2026", "08-09-2026"), p.hash)).rejects.toMatchObject({ status: 409 }); // text changed after preview
    const stray = await previewTimetableImport(MD + "\n| Friday | Test Subject |");
    expect(stray.canImport).toBe(false); // a row outside any table is reported, not silently dropped
    const r = await importTimetable(w.actor, MD, p.hash);
    expect(r.created.map((c) => c.section)).toEqual(["A", "B"]);
    expect((await previewTimetableImport(MD)).canImport).toBe(false);
  });

  it("validates times, overlaps and unknown subjects", () => {
    const e = { day: 1, label: "X", kind: "class" as const, options: [{ subjectCode: "TST101" }] };
    const issues = checkEntries([{ ...e, start: "10:00", end: "09:00" }, { ...e, start: "09:00", end: "09:50" }, { ...e, start: "09:30", end: "10:00", options: [{ subjectCode: "NOPE" }] }], new Set(["TST101"]));
    expect(issues.map((i) => i.message)).toEqual(expect.arrayContaining([
      "The end time must be after the start time.", 'Subject code "NOPE" is not set up.', expect.stringMatching(/overlaps/),
    ]));
  });
});

describe("timetable and attendance", () => {
  it("a scheduled period is not a class until recorded; recording it links the session and prevents duplicates", async () => {
    const { first } = await imported();
    expect(first.options[0].state).toBe("scheduled");
    expect(await db.select().from(classSessions)).toHaveLength(0);

    const req = { sectionSubjectId: w.ssA.id, date: MONDAY, present: ["001"], absent: [] as string[], unlisted: "absent" as const, timetableEntryId: first.entryId };
    const p = await previewAttendance(w.actor, req);
    expect(p.class.slot).toBe("09:00-09:50");
    await confirmOperation(w.actor, p.operationId!);
    const p2 = await previewAttendance(w.actor, { ...req, present: ["001", "002"] });
    await confirmOperation(w.actor, p2.operationId!);
    const sessions = await db.select().from(classSessions);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].timetableEntryId).toBe(first.entryId);
    expect((await daySchedule(MONDAY, w.sectionA.id)).periods.find((x) => x.start === "09:00")!.options[0].state).toBe("conducted");

    await expect(previewAttendance(w.actor, { ...req, date: TUESDAY })).rejects.toMatchObject({ status: 422 }); // Monday's period on a Tuesday
    await expect(previewAttendance(w.actor, { ...req, sectionSubjectId: w.ssB.id })).rejects.toMatchObject({ status: 422 }); // another section's period
  });

  it("cancelled and rescheduled classes are kept but not counted; reschedules can be recorded in advance", async () => {
    const { first } = await imported();
    const key = { sectionSubjectId: w.ssA.id, date: MONDAY, timetableEntryId: first.entryId };
    await setClassStatus(w.actor, key, "cancelled");
    expect((await daySchedule(MONDAY, w.sectionA.id)).periods.find((x) => x.start === "09:00")!.options[0].state).toBe("cancelled");
    await expect(setClassStatus(w.actor, { ...key, rescheduledTo: "next week" }, "rescheduled")).rejects.toMatchObject({ status: 422 });
    await setClassStatus(w.actor, { ...key, date: "2027-01-04", rescheduledTo: "2027-01-09 10:45-11:35" }, "rescheduled");
    const s = await db.select().from(classSessions);
    expect(s.map((x) => x.status).sort()).toEqual(["cancelled", "rescheduled"]);
    expect((await attendanceStats({ sectionId: w.sectionA.id })).every((r) => r.conducted === 0)).toBe(true);
  });

  it("a revised timetable starts on its own date; history keeps pointing at the old periods", async () => {
    const { first } = await imported();
    const p = await previewAttendance(w.actor, { sectionSubjectId: w.ssA.id, date: MONDAY, present: ["001"], absent: [], unlisted: "absent", timetableEntryId: first.entryId });
    await confirmOperation(w.actor, p.operationId!);
    const oldId = first.entryId;
    const [published] = await db.select().from(timetables).where(eq(timetables.sectionId, w.sectionA.id));
    const draft = await reviseTimetable(w.actor, published.id);
    const d = await timetableDetail(draft.id);
    const entries = d.entries.filter((e) => e.label !== "CP").map((e) => ({ ...e, kind: e.kind as "class" | "lab_rotation" | "activity" }));
    await saveDraftEntries(w.actor, draft.id, entries, {});
    await publishDraft(w.actor, draft.id, "2026-12-14");

    const [old] = await db.select().from(timetables).where(eq(timetables.id, published.id));
    expect(old.effectiveTo).toBe("2026-12-13");
    expect(await db.select().from(timetableEntries).where(eq(timetableEntries.id, oldId))).toHaveLength(1);
    expect((await db.select().from(classSessions))[0].timetableEntryId).toBe(oldId);
    expect((await daySchedule(MONDAY, w.sectionA.id)).periods.some((x) => x.label === "CP")).toBe(true);
    expect((await daySchedule("2026-12-14", w.sectionA.id)).periods.some((x) => x.label === "CP")).toBe(false);
    expect((await weekTimetable({ date: "2026-12-14", sectionId: w.sectionA.id })).entries.every((e) => e.timetableId === draft.id)).toBe(true);
  });

  it("a holiday is shown, never assumed; recording a class on it warns", async () => {
    const { first } = await imported();
    await addHoliday(w.actor, { date: MONDAY, label: "Test holiday" });
    expect((await daySchedule(MONDAY, w.sectionA.id)).periods[0].options[0].state).toBe("holiday");
    const p = await previewAttendance(w.actor, { sectionSubjectId: w.ssA.id, date: MONDAY, present: ["001"], absent: [], unlisted: "absent", timetableEntryId: first.entryId });
    expect(p.issues.some((i) => /holiday/.test(i.message) && !i.blocking)).toBe(true);
  });

  it("WhatsApp proposes the section's timetable classes; picking one goes straight to entry, Class not held asks", async () => {
    await imported();
    const me = { id: w.me.id, name: w.me.name };
    const rows = (o: { messages: { kind: string }[] }) => o.messages.map((m) => ("options" in m ? (m.options as { title: string; description?: string }[]).map((x) => `${x.title} ${x.description ?? ""}`).join("\n") : "")).join("\n");
    let out = await respond(me, { step: "awaiting_session", data: { flow: "mark", sectionId: w.sectionA.id } }, { text: "07-12-2026" });
    expect(out.step).toBe("awaiting_class");
    expect(rows(out)).toMatch(/🕘 09:00–09:50 · TST101 /);
    expect(rows(out)).toMatch(/ A1 🕘 09:50–12:25 · TST102L /);
    expect(rows(out)).toMatch(/Another subject/);
    const picked = await respond(me, { step: out.step, data: out.data }, { text: "1" });
    expect(picked.step).toBe("awaiting_input"); // picking the class means it was held

    out = await respond(me, { step: "awaiting_session", data: { flow: "status", sectionId: w.sectionA.id } }, { text: "07-12-2026" });
    out = await respond(me, { step: out.step, data: out.data }, { text: "1" });
    expect(out.step).toBe("awaiting_held");
    const cancelled = await respond(me, { step: out.step, data: out.data }, { text: "2" });
    expect(cancelled.messages.map((m) => ("text" in m ? m.text : "")).join("\n")).toMatch(/was cancelled/);
    expect((await db.select().from(classSessions))[0]).toMatchObject({ status: "cancelled", slot: "09:00-09:50" });
  });
});
