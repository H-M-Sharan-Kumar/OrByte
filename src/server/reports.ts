import ExcelJS from "exceljs";
import { and, asc, desc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  academicYears, assessments, attendanceRecords, CATEGORIES, classSessions, faculty, markRecords, type ReportRequest, reportJobs,
  sectionSubjects, sections, students, subjects,
} from "@/db/schema";
import { attendanceStats, overall } from "./attendance";
import { type Actor, AppError, badRequest, formatDate, formatTime, isDate, notFound, percent, today } from "./core";
import { currentYear } from "./setup";
import { enqueue } from "./whatsapp/outbox";

export const reportRequestSchema = z.object({
  type: z.enum(["attendance", "marks", "complete"]),
  scope: z.enum(["student", "section", "all"]),
  studentId: z.uuid().optional(),
  sectionId: z.uuid().optional(),
  subjectId: z.uuid().optional(),
  from: z.string().refine(isDate, "Invalid date").optional(),
  to: z.string().refine(isDate, "Invalid date").optional(),
}).refine((r) => r.scope !== "student" || r.studentId, "Choose a student.")
  .refine((r) => r.scope !== "section" || r.sectionId, "Choose a section.")
  .refine((r) => !r.from || !r.to || r.from <= r.to, "The start date must be before the end date.");

export const TYPE_LABEL = { attendance: "Attendance report", marks: "Marks report", complete: "Complete academic report" } as const;

/** Who and what a request covers, resolved once so every sheet uses the same scope. */
async function resolveScope(req: ReportRequest) {
  let sectionIds: string[];
  let studentFilter: string[] | undefined;
  let label: string;
  if (req.scope === "student") {
    const s = await db.query.students.findFirst({ where: eq(students.id, req.studentId!) });
    if (!s) throw notFound("Student");
    sectionIds = [s.sectionId];
    studentFilter = [s.id];
    label = `${s.usn} ${s.name}`;
  } else if (req.scope === "section") {
    const sec = await db.query.sections.findFirst({ where: eq(sections.id, req.sectionId!) });
    if (!sec) throw notFound("Section");
    sectionIds = [sec.id];
    label = `Section ${sec.name}`;
  } else {
    const year = await currentYear();
    if (!year) throw badRequest("No current academic year is set.");
    sectionIds = (await db.select({ id: sections.id }).from(sections).where(eq(sections.academicYearId, year.id))).map((s) => s.id);
    label = `All sections ${year.label}`;
  }
  const subject = req.subjectId ? await db.query.subjects.findFirst({ where: eq(subjects.id, req.subjectId) }) : null;
  if (req.subjectId && !subject) throw notFound("Subject");
  const people = sectionIds.length
    ? await db.select({ id: students.id, usn: students.usn, name: students.name, active: students.active, section: sections.name, year: academicYears.label })
      .from(students).innerJoin(sections, eq(sections.id, students.sectionId)).innerJoin(academicYears, eq(academicYears.id, sections.academicYearId))
      .where(and(studentFilter ? inArray(students.id, studentFilter) : and(inArray(students.sectionId, sectionIds), eq(students.active, true))))
      .orderBy(asc(sections.name), asc(students.usn))
    : [];
  return { sectionIds, studentIds: people.map((p) => p.id), people, subject, label };
}

const none = ["00000000-0000-0000-0000-000000000000"];
const ids = (list: string[]) => (list.length ? list : none);

async function attendanceDetail(scope: Awaited<ReturnType<typeof resolveScope>>, req: ReportRequest) {
  const where: SQL[] = [inArray(students.id, ids(scope.studentIds))];
  if (req.subjectId) where.push(eq(sectionSubjects.subjectId, req.subjectId));
  if (req.from) where.push(gte(classSessions.date, req.from));
  if (req.to) where.push(lte(classSessions.date, req.to));
  return db.select({
    date: classSessions.date, slot: classSessions.slot, sessionStatus: classSessions.status, section: sections.name,
    subjectCode: subjects.code, subjectName: subjects.name, usn: students.usn, name: students.name,
    status: attendanceRecords.status, corrected: attendanceRecords.corrected,
  }).from(classSessions)
    .innerJoin(sectionSubjects, eq(sectionSubjects.id, classSessions.sectionSubjectId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .innerJoin(sections, eq(sections.id, sectionSubjects.sectionId))
    .innerJoin(students, eq(students.sectionId, sectionSubjects.sectionId))
    .leftJoin(attendanceRecords, and(eq(attendanceRecords.sessionId, classSessions.id), eq(attendanceRecords.studentId, students.id)))
    .where(and(...where))
    .orderBy(asc(classSessions.date), asc(classSessions.slot), asc(sections.name), asc(subjects.code), asc(students.usn));
}

async function marksDetail(scope: Awaited<ReturnType<typeof resolveScope>>, req: ReportRequest) {
  const where: SQL[] = [inArray(students.id, ids(scope.studentIds))];
  if (req.subjectId) where.push(eq(sectionSubjects.subjectId, req.subjectId));
  return db.select({
    usn: students.usn, name: students.name, studentId: students.id, section: sections.name, subjectCode: subjects.code, subjectName: subjects.name,
    category: assessments.category, assessment: assessments.name, date: assessments.date, maxMarks: assessments.maxMarks,
    score: markRecords.score, corrected: markRecords.corrected,
  }).from(assessments)
    .innerJoin(sectionSubjects, eq(sectionSubjects.id, assessments.sectionSubjectId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .innerJoin(sections, eq(sections.id, sectionSubjects.sectionId))
    .innerJoin(students, eq(students.sectionId, sectionSubjects.sectionId))
    .leftJoin(markRecords, and(eq(markRecords.assessmentId, assessments.id), eq(markRecords.studentId, students.id)))
    .where(and(...where))
    .orderBy(asc(sections.name), asc(students.usn), asc(subjects.code), asc(assessments.createdAt));
}

type Sheet = { name: string; columns: { header: string; width: number }[]; rows: (string | number | null)[][]; empty: string };

function addSheet(book: ExcelJS.Workbook, s: Sheet) {
  const ws = book.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = s.columns.map((c) => ({ header: c.header, width: c.width }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F2F4" } };
  if (s.rows.length) ws.addRows(s.rows);
  else ws.addRow([s.empty]);
  ws.autoFilter = s.rows.length ? { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } } : undefined;
  return s.rows.length;
}

const STATUS = { present: "Present", absent: "Absent" } as const;
const pct = (v: number | null) => (v === null ? "Not available" : v);

export async function buildWorkbook(req: ReportRequest, generatedBy: string, source: string) {
  const scope = await resolveScope(req);
  const book = new ExcelJS.Workbook();
  book.creator = "OrByte";
  book.created = new Date();
  const expected = new Map<string, number>();
  const wantAttendance = req.type !== "marks";
  const wantMarks = req.type !== "attendance";

  expected.set("Student Profile", addSheet(book, {
    name: "Student Profile",
    columns: [{ header: "USN", width: 16 }, { header: "Name", width: 30 }, { header: "Section", width: 12 }, { header: "Academic year", width: 14 }, { header: "Status", width: 10 }],
    rows: scope.people.map((p) => [p.usn, p.name, p.section, p.year, p.active ? "Active" : "Inactive"]),
    empty: "No students are registered for this selection.",
  }));

  let sessionsCount = 0;
  if (wantAttendance) {
    const detail = await attendanceDetail(scope, req);
    sessionsCount = new Set(detail.map((d) => `${d.date}|${d.slot}|${d.section}|${d.subjectCode}`)).size;
    expected.set("Attendance Detail", addSheet(book, {
      name: "Attendance Detail",
      columns: [{ header: "Date", width: 12 }, { header: "Period", width: 10 }, { header: "Section", width: 10 }, { header: "Subject code", width: 13 }, { header: "Subject", width: 28 }, { header: "USN", width: 16 }, { header: "Name", width: 28 }, { header: "Status", width: 22 }, { header: "Corrected", width: 10 }],
      rows: detail.map((d) => [formatDate(d.date), d.slot, d.section, d.subjectCode, d.subjectName, d.usn, d.name,
        d.sessionStatus === "cancelled" ? "Class cancelled (not counted)" : d.sessionStatus === "rescheduled" ? "Class rescheduled (not counted)" : d.status ? STATUS[d.status] : "Unmarked", d.corrected ? "Yes" : ""]),
      empty: "No attendance has been recorded for this selection.",
    }));
    const stats = await attendanceStats({ studentIds: scope.studentIds, subjectId: req.subjectId, from: req.from, to: req.to });
    const byStudent = Map.groupBy(stats, (s) => s.studentId);
    const rows: Sheet["rows"] = [];
    for (const p of scope.people) {
      const list = byStudent.get(p.id) ?? [];
      for (const s of list) rows.push([p.usn, p.name, p.section, `${s.subjectCode} ${s.subjectName}`, s.conducted, s.present, s.absent, s.unmarked, pct(s.percent)]);
      if (list.length) {
        const o = overall(list);
        rows.push([p.usn, p.name, p.section, "Overall", o.conducted, o.present, o.absent, o.unmarked, pct(o.percent)]);
      }
    }
    expected.set("Attendance Summary", addSheet(book, {
      name: "Attendance Summary",
      columns: [{ header: "USN", width: 16 }, { header: "Name", width: 28 }, { header: "Section", width: 10 }, { header: "Subject", width: 32 }, { header: "Classes conducted", width: 18 }, { header: "Present", width: 10 }, { header: "Absent", width: 10 }, { header: "Unmarked", width: 11 }, { header: "Attendance %", width: 14 }],
      rows,
      empty: "No classes have been recorded for this selection.",
    }));
  }

  let assessmentsCount = 0;
  if (wantMarks) {
    const detail = await marksDetail(scope, req);
    assessmentsCount = new Set(detail.map((d) => `${d.section}|${d.subjectCode}|${d.assessment}`)).size;
    expected.set("Assessment Marks", addSheet(book, {
      name: "Assessment Marks",
      columns: [{ header: "USN", width: 16 }, { header: "Name", width: 28 }, { header: "Section", width: 10 }, { header: "Subject code", width: 13 }, { header: "Subject", width: 28 }, { header: "Category", width: 22 }, { header: "Assessment", width: 22 }, { header: "Date", width: 12 }, { header: "Maximum", width: 10 }, { header: "Marks", width: 12 }, { header: "Corrected", width: 10 }],
      rows: detail.map((d) => [d.usn, d.name, d.section, d.subjectCode, d.subjectName, CATEGORIES[d.category], d.assessment, d.date ? formatDate(d.date) : "",
        d.maxMarks, d.score === null ? "Not entered" : Number(d.score), d.corrected ? "Yes" : ""]),
      empty: "No assessments have been created for this selection.",
    }));
    const groups = Map.groupBy(detail, (d) => `${d.studentId}|${d.subjectCode}`);
    const rows: Sheet["rows"] = [];
    for (const list of groups.values()) {
      const d = list[0];
      const recorded = list.filter((x) => x.score !== null);
      const got = recorded.reduce((a, x) => a + Number(x.score), 0);
      const outOf = recorded.reduce((a, x) => a + x.maxMarks, 0);
      rows.push([d.usn, d.name, d.section, `${d.subjectCode} ${d.subjectName}`, list.length, recorded.length, list.length - recorded.length,
        recorded.length ? Math.round(got * 100) / 100 : "Not available", recorded.length ? outOf : "Not available", pct(percent(got, outOf))]);
    }
    expected.set("Academic Summary", addSheet(book, {
      name: "Academic Summary",
      columns: [{ header: "USN", width: 16 }, { header: "Name", width: 28 }, { header: "Section", width: 10 }, { header: "Subject", width: 32 }, { header: "Assessments", width: 13 }, { header: "Marks recorded", width: 15 }, { header: "Not entered", width: 12 }, { header: "Marks obtained (recorded)", width: 24 }, { header: "Maximum (recorded)", width: 19 }, { header: "Percentage (recorded)", width: 21 }],
      rows,
      empty: "No assessments have been created for this selection.",
    }));
  }

  const meta: [string, string | number][] = [
    ["Report", TYPE_LABEL[req.type]],
    ["Scope", scope.label],
    ["Subject filter", scope.subject ? `${scope.subject.code} ${scope.subject.name}` : "All subjects"],
    ["Attendance date range", req.from || req.to ? `${req.from ? formatDate(req.from) : "start"} to ${req.to ? formatDate(req.to) : "today"}` : "All dates"],
    ["Students", scope.people.length],
    ...(wantAttendance ? [["Classes included", sessionsCount] as [string, number]] : []),
    ...(wantMarks ? [["Assessments included", assessmentsCount] as [string, number]] : []),
    ["Generated at", formatTime(new Date())],
    ["Generated by", generatedBy],
    ["Requested from", source.startsWith("whatsapp") ? "WhatsApp" : "Website"],
    ["Attendance %", "Present ÷ (Present + Absent) × 100 for conducted classes. Cancelled classes are excluded. Unmarked classes are listed separately and are not counted as absent."],
    ["Overall attendance", "Total present ÷ total recorded across subjects (not an average of subject percentages)."],
    ["Marks", "Percentages use only assessments with recorded marks. No grades, weightings or pass marks are applied."],
  ];
  expected.set("Report Metadata", addSheet(book, { name: "Report Metadata", columns: [{ header: "Field", width: 24 }, { header: "Value", width: 90 }], rows: meta, empty: "" }));

  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  await validateWorkbook(buffer, expected);
  const stamp = today();
  const filename = `OrByte-${req.type}-${scope.label}-${stamp}`.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 110) + ".xlsx";
  return { buffer, filename, students: scope.people.length };
}

/** Re-reads the file we produced: every sheet present with the row count we wrote. */
export async function validateWorkbook(buffer: Buffer, expected: Map<string, number>) {
  const check = new ExcelJS.Workbook();
  await check.xlsx.load(buffer as unknown as ArrayBuffer);
  for (const [name, rows] of expected) {
    const ws = check.getWorksheet(name);
    const actual = ws ? ws.actualRowCount - 1 : -1;
    if (!ws || actual !== Math.max(rows, 1)) throw new AppError(500, "report_invalid", `Report check failed on sheet "${name}".`);
  }
}

// ---------- Jobs: one path for website downloads and WhatsApp documents ----------

export async function createReport(actor: Actor, request: ReportRequest) {
  const req = reportRequestSchema.parse(request) as ReportRequest;
  const [job] = await db.insert(reportJobs).values({ facultyId: actor.facultyId, request: req, source: actor.source }).returning();
  return job;
}

async function generate(job: typeof reportJobs.$inferSelect) {
  const me = await db.query.faculty.findFirst({ where: eq(faculty.id, job.facultyId) });
  try {
    const out = await buildWorkbook(job.request, me?.name ?? "Faculty", job.source);
    const [done] = await db.update(reportJobs).set({ status: "ready", file: out.buffer, filename: out.filename, error: null })
      .where(eq(reportJobs.id, job.id)).returning();
    if (job.source.startsWith("whatsapp") && me?.whatsappNumber) {
      await enqueue(me.id, me.whatsappNumber, { kind: "document", filename: out.filename, caption: `${TYPE_LABEL[job.request.type]} is ready.` }, job.id);
    }
    return done;
  } catch (e) {
    const message = e instanceof AppError ? e.message : "The report could not be generated.";
    const final = job.attempts >= 3 || e instanceof AppError;
    await db.update(reportJobs).set({ status: final ? "failed" : "queued", error: message }).where(eq(reportJobs.id, job.id));
    if (final && job.source.startsWith("whatsapp") && me?.whatsappNumber) {
      await enqueue(me.id, me.whatsappNumber, { kind: "text", text: `Sorry, your ${TYPE_LABEL[job.request.type].toLowerCase()} could not be prepared. ${message}\nReply 4 from the main menu to try again.` });
    }
    if (!(e instanceof AppError)) console.error("report generation failed", job.id, e);
    return null;
  }
}

/** Website: generate now and return the file. */
export async function generateNow(jobId: string) {
  const [job] = await db.update(reportJobs).set({ status: "running", attempts: sql`${reportJobs.attempts} + 1`, startedAt: new Date() })
    .where(and(eq(reportJobs.id, jobId), eq(reportJobs.status, "queued"))).returning();
  if (!job) throw notFound("Report");
  const done = await generate(job);
  if (!done) {
    const failed = await db.query.reportJobs.findFirst({ where: eq(reportJobs.id, jobId) });
    throw new AppError(500, "report_failed", failed?.error ?? "The report could not be generated.");
  }
  return done;
}

/** Worker (called by n8n): claim the oldest queued job, or one stuck running for 5+ minutes. */
export async function runNextReport() {
  const claimed = await db.execute<{ id: string }>(sql`
    update ${reportJobs} set status = 'running', attempts = attempts + 1, started_at = now()
    where id = (
      select id from ${reportJobs}
      where status = 'queued' or (status = 'running' and started_at < now() - interval '5 minutes' and attempts < 3)
      order by created_at limit 1 for update skip locked
    ) returning id`);
  const id = claimed.rows[0]?.id;
  if (!id) return null;
  const job = (await db.query.reportJobs.findFirst({ where: eq(reportJobs.id, id) }))!;
  const done = await generate(job);
  return { id, status: done ? "ready" : "not_ready" };
}

export async function reportFile(jobId: string, facultyId?: string) {
  const job = await db.query.reportJobs.findFirst({ where: and(eq(reportJobs.id, jobId), facultyId ? eq(reportJobs.facultyId, facultyId) : undefined) });
  if (!job || job.status !== "ready" || !job.file) throw notFound("Report file");
  return { filename: job.filename!, file: job.file };
}

export async function recentReports(facultyId: string) {
  return db.select({
    id: reportJobs.id, request: reportJobs.request, source: reportJobs.source, status: reportJobs.status, filename: reportJobs.filename,
    error: reportJobs.error, createdAt: reportJobs.createdAt,
  }).from(reportJobs).where(and(eq(reportJobs.facultyId, facultyId), or(eq(reportJobs.status, "ready"), eq(reportJobs.status, "failed"), eq(reportJobs.status, "queued"), eq(reportJobs.status, "running"))))
    .orderBy(desc(reportJobs.createdAt)).limit(20);
}
