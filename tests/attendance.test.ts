import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { attendanceRecords, auditEvents, classSessions } from "@/db/schema";
import { attendanceStats, classSheet, overall, previewAttendance, setClassStatus } from "@/server/attendance";
import { today } from "@/server/core";
import { cancelOperation, confirmOperation } from "@/server/operations";
import { world } from "./fixtures";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => { w = await world(); });
const base = () => ({ sectionSubjectId: w.ssA.id, date: "2026-12-01", present: [] as string[], absent: [] as string[], unlisted: "ask" as const });

describe("attendance preview and confirm", () => {
  it("preview saves nothing; present-only listing must resolve the unlisted students explicitly", async () => {
    const p = await previewAttendance(w.actor, { ...base(), present: ["001", "002"] });
    expect(p.canConfirm).toBe(false);
    expect(p.operationId).toBeNull();
    expect(p.needsDecision).toEqual({ unlistedCount: 3 });
    expect(await db.select().from(classSessions)).toHaveLength(0);

    const p2 = await previewAttendance(w.actor, { ...base(), present: ["001", "002"], unlisted: "absent" });
    expect(p2.canConfirm).toBe(true);
    expect(p2.counts).toEqual({ total: 5, present: 2, absent: 3, unmarked: 0 });
    expect(await db.select().from(attendanceRecords)).toHaveLength(0);

    const r = await confirmOperation(w.actor, p2.operationId!);
    expect(r).toMatchObject({ kind: "attendance", saved: 5, present: 2, absent: 3 });
    expect(await db.select().from(attendanceRecords)).toHaveLength(5);
  });

  it("confirm is idempotent and a cancelled preview cannot be saved", async () => {
    const p = await previewAttendance(w.actor, { ...base(), present: ["001"], unlisted: "absent" });
    const first = await confirmOperation(w.actor, p.operationId!);
    const again = await confirmOperation(w.actor, p.operationId!);
    expect(again).toEqual(first);
    expect(await db.select().from(classSessions)).toHaveLength(1);

    const q = await previewAttendance(w.actor, { ...base(), date: "2026-12-02", present: ["001"], unlisted: "absent" });
    await cancelOperation(w.actor, q.operationId!);
    await expect(confirmOperation(w.actor, q.operationId!)).rejects.toMatchObject({ code: "cancelled" });
  });

  it("blocking issues prevent a preview from being confirmable", async () => {
    const p = await previewAttendance(w.actor, { ...base(), present: ["001", "099"], unlisted: "absent" });
    expect(p.canConfirm).toBe(false);
    expect(p.issues[0]).toMatchObject({ type: "unmatched", token: "099" });
  });

  it("re-entering a class updates instead of duplicating, shows the diff, and audits before/after", async () => {
    const p = await previewAttendance(w.actor, { ...base(), present: ["001", "002"], unlisted: "absent" });
    await confirmOperation(w.actor, p.operationId!);
    const edit = await previewAttendance(w.actor, { ...base(), absent: ["001"], unlisted: "leave" });
    expect(edit.existingSession).not.toBeNull();
    expect(edit.corrections).toEqual([expect.objectContaining({ usn: "1TS26XX001", from: "present", to: "absent" })]);
    expect(edit.changedCount).toBe(1);
    await confirmOperation(w.actor, edit.operationId!);
    expect(await db.select().from(classSessions)).toHaveLength(1);
    const rows = await db.select().from(attendanceRecords);
    expect(rows.filter((r) => r.status === "present")).toHaveLength(1);
    expect(rows.find((r) => r.corrected)).toBeDefined();
    const audits = await db.select().from(auditEvents).where(eq(auditEvents.action, "attendance.correct"));
    expect(audits[0]).toMatchObject({ before: { status: "present" }, after: expect.objectContaining({ status: "absent" }) });
  });

  it("a preview made before someone else saved the same class is rejected as stale", async () => {
    const a = await previewAttendance(w.actor, { ...base(), present: ["001"], unlisted: "absent" });
    const b = await previewAttendance(w.actor, { ...base(), present: ["002"], unlisted: "absent" });
    await confirmOperation(w.actor, a.operationId!);
    await expect(confirmOperation(w.actor, b.operationId!)).rejects.toMatchObject({ code: "stale" });
    expect((await db.select().from(attendanceRecords)).filter((r) => r.status === "present")).toHaveLength(1);
  });

  it("concurrent confirms of the same class save exactly one version", async () => {
    const a = await previewAttendance(w.actor, { ...base(), present: ["001"], unlisted: "absent" });
    const b = await previewAttendance(w.actor, { ...base(), present: ["002"], unlisted: "absent" });
    const results = await Promise.allSettled([confirmOperation(w.actor, a.operationId!), confirmOperation(w.actor, b.operationId!)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.select().from(attendanceRecords)).toHaveLength(5);
  });

  it("rejects future dates and other faculty's previews", async () => {
    await expect(previewAttendance(w.actor, { ...base(), date: "2999-01-01", present: ["001"] })).rejects.toMatchObject({ status: 422 });
    const p = await previewAttendance(w.actor, { ...base(), date: today(), present: ["001"], unlisted: "absent" });
    await expect(confirmOperation({ facultyId: "00000000-0000-0000-0000-000000000000", source: "website" }, p.operationId!)).rejects.toMatchObject({ status: 404 });
  });

  it("unmarked students are not counted as absent; cancelled classes are excluded", async () => {
    let p = await previewAttendance(w.actor, { ...base(), present: ["001"], absent: ["002"], unlisted: "leave" });
    await confirmOperation(w.actor, p.operationId!);
    p = await previewAttendance(w.actor, { ...base(), date: "2026-12-02", present: ["001", "002"], unlisted: "absent" });
    await confirmOperation(w.actor, p.operationId!);
    p = await previewAttendance(w.actor, { ...base(), date: "2026-12-03", absent: ["001"], unlisted: "present" });
    await confirmOperation(w.actor, p.operationId!);
    await setClassStatus(w.actor, { sectionSubjectId: w.ssA.id, date: "2026-12-03" }, "cancelled");

    const stats = await attendanceStats({ sectionId: w.sectionA.id });
    const s1 = stats.find((s) => s.studentId === p.present[0].studentId)!; // student 002 (present on day 3)
    expect(s1).toMatchObject({ conducted: 2, present: 1, absent: 1, unmarked: 0, percent: 50 });
    const s3 = stats.find((s) => s.studentId === p.present[1].studentId)!; // student 003: unmarked day 1, absent day 2
    expect(s3).toMatchObject({ conducted: 2, present: 0, absent: 1, unmarked: 1, percent: 0 });
    expect(overall([{ conducted: 4, present: 3, absent: 1 }, { conducted: 10, present: 1, absent: 9 }]).percent).toBe(28.6);

    const sheet = await classSheet({ sectionSubjectId: w.ssA.id, date: "2026-12-01" });
    expect(sheet.students.map((s) => s.status)).toEqual(["present", "absent", null, null, null]);
  });
});
