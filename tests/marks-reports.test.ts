import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { markRecords } from "@/db/schema";
import { previewAttendance } from "@/server/attendance";
import { assessmentSheet, createAssessment, parseMarkLines, previewMarks, updateAssessment } from "@/server/marks";
import { confirmOperation } from "@/server/operations";
import { buildWorkbook, createReport, generateNow, reportFile } from "@/server/reports";
import { studentProfile } from "@/server/students";
import { world } from "./fixtures";

let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => { w = await world(); });

describe("marks", () => {
  it("parses one entry per line in the documented formats", () => {
    expect(parseMarkLines("006 - 18\n007: 19.5\n3BR25AI008 20\n\nnonsense line here")).toEqual({
      rows: [{ token: "006", score: "18" }, { token: "007", score: "19.5" }, { token: "3BR25AI008", score: "20" }],
      unreadable: ["nonsense line here"],
    });
  });

  it("saves accepted rows only, after confirmation, and shows rejected ones", async () => {
    const a = await createAssessment(w.actor, { sectionSubjectId: w.ssA.id, category: "ia1", maxMarks: 20 });
    const p = await previewMarks(w.actor, { assessmentId: a.id, text: "001 - 18\n002 - 25\n003 - x" });
    expect(p.accepted).toHaveLength(1);
    expect(p.rejected.map((r) => r.token)).toEqual(["002", "003"]);
    expect(await db.select().from(markRecords)).toHaveLength(0);
    const r = await confirmOperation(w.actor, p.operationId!);
    expect(r).toMatchObject({ kind: "marks", saved: 1 });
    const sheet = await assessmentSheet(a.id);
    expect(sheet.students.map((s) => s.score)).toEqual([18, null, null, null, null]);
  });

  it("corrections are tracked and max marks cannot drop below a saved score", async () => {
    const a = await createAssessment(w.actor, { sectionSubjectId: w.ssA.id, category: "assignment", maxMarks: 10 });
    await confirmOperation(w.actor, (await previewMarks(w.actor, { assessmentId: a.id, text: "001 9" })).operationId!);
    const p = await previewMarks(w.actor, { assessmentId: a.id, text: "001 7" });
    expect(p.corrections).toEqual([expect.objectContaining({ before: 9, score: 7 })]);
    await confirmOperation(w.actor, p.operationId!);
    const [row] = await db.select().from(markRecords);
    expect(row).toMatchObject({ score: 7, corrected: true });
    await expect(updateAssessment(w.actor, a.id, { maxMarks: 5 })).rejects.toMatchObject({ status: 422 });
  });

  it("a marks preview goes stale if the maximum changes before confirmation", async () => {
    const a = await createAssessment(w.actor, { sectionSubjectId: w.ssA.id, category: "practical", maxMarks: 50 });
    const p = await previewMarks(w.actor, { assessmentId: a.id, text: "001 30" });
    await updateAssessment(w.actor, a.id, { maxMarks: 40 });
    await expect(confirmOperation(w.actor, p.operationId!)).rejects.toMatchObject({ code: "stale" });
  });
});

describe("student profile and Excel", () => {
  async function seed() {
    const p = await previewAttendance(w.actor, { sectionSubjectId: w.ssA.id, date: "2026-12-01", present: ["001"], absent: [], unlisted: "absent" });
    await confirmOperation(w.actor, p.operationId!);
    const a = await createAssessment(w.actor, { sectionSubjectId: w.ssA.id, category: "ia1", maxMarks: 20 });
    await confirmOperation(w.actor, (await previewMarks(w.actor, { assessmentId: a.id, text: "001 15" })).operationId!);
    return p.present[0].studentId;
  }

  it("profile shows attendance, marks (missing vs recorded) and history", async () => {
    const id = await seed();
    const prof = await studentProfile(id);
    expect(prof.attendance.overall).toMatchObject({ conducted: 1, present: 1, percent: 100 });
    expect(prof.marks[0]).toMatchObject({ score: 15, percent: 75 });
    expect(prof.history.map((h) => h.action).sort()).toEqual(["attendance.record", "marks.record", "student.create"]);
  });

  it("complete section workbook has all six sheets with matching rows and validates", async () => {
    await seed();
    const out = await buildWorkbook({ type: "complete", scope: "section", sectionId: w.sectionA.id }, "Test", "website");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(out.buffer as unknown as ArrayBuffer);
    expect(book.worksheets.map((s) => s.name)).toEqual(["Student Profile", "Attendance Detail", "Attendance Summary", "Assessment Marks", "Academic Summary", "Report Metadata"]);
    expect(book.getWorksheet("Student Profile")!.actualRowCount).toBe(6);
    expect(book.getWorksheet("Attendance Detail")!.actualRowCount).toBe(6);
    const detail = book.getWorksheet("Attendance Detail")!.getRow(2).values as unknown[];
    expect(detail).toContain("Present");
    // Section B students must not appear in a section A report.
    const usns = (book.getWorksheet("Student Profile")!.getColumn(1).values as unknown[]).filter((v) => typeof v === "string" && v.startsWith("1TS"));
    expect(usns.every((u) => (u as string).startsWith("1TS26XX"))).toBe(true);
  });

  it("empty selections say so instead of showing zeros", async () => {
    const out = await buildWorkbook({ type: "attendance", scope: "section", sectionId: w.sectionB.id }, "Test", "website");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(out.buffer as unknown as ArrayBuffer);
    expect(book.getWorksheet("Attendance Detail")!.getRow(2).getCell(1).text).toMatch(/No attendance has been recorded/);
  });

  it("website report job produces a downloadable file", async () => {
    await seed();
    const job = await createReport(w.actor, { type: "marks", scope: "all" });
    const done = await generateNow(job.id);
    expect(done.status).toBe("ready");
    const f = await reportFile(job.id, w.me.id);
    expect(f.filename).toMatch(/^OrByte-marks-All-sections-2026-27-\d{4}-\d{2}-\d{2}\.xlsx$/);
    await expect(reportFile(job.id, "00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
  });
});
