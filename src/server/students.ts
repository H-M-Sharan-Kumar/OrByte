import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  academicYears, assessments, attendanceRecords, auditEvents, classSessions, markRecords, sectionSubjects, sections, students, subjects,
} from "@/db/schema";
import { attendanceStats, overall } from "./attendance";
import { notFound, percent } from "./core";
import { matcher, normalizeUsn } from "./identity";
import { roster } from "./setup";

export async function listStudents(filter: { sectionId?: string; q?: string; includeInactive?: boolean }) {
  const where: SQL[] = [];
  if (filter.sectionId) where.push(eq(students.sectionId, filter.sectionId));
  if (!filter.includeInactive) where.push(eq(students.active, true));
  const q = filter.q?.trim();
  if (q) where.push(or(ilike(students.usn, `%${q.replace(/[%_\\]/g, "")}%`), ilike(students.name, `%${q.replace(/[%_\\]/g, "")}%`))!);
  const rows = await db.select({
    id: students.id, usn: students.usn, name: students.name, active: students.active, sectionId: sections.id, sectionName: sections.name,
  }).from(students).innerJoin(sections, eq(sections.id, students.sectionId)).where(and(...where)).orderBy(asc(sections.name), asc(students.usn)).limit(500);
  const stats = rows.length ? await attendanceStats({ studentIds: rows.map((r) => r.id) }) : [];
  const byStudent = Map.groupBy(stats, (s) => s.studentId);
  return rows.map((r) => ({ ...r, attendance: overall(byStudent.get(r.id) ?? []) }));
}

/** Full USN anywhere, or the last digits within one section. Returns the student or why not. */
export async function findStudent(token: string, sectionId?: string) {
  const usn = normalizeUsn(token);
  const exact = await db.query.students.findFirst({ where: eq(students.usn, usn) });
  if (exact) return { student: exact };
  if (!sectionId) return { problem: `${token} was not found. Send the full USN, or choose a section first and send the last three digits.` };
  const m = matcher(await roster(sectionId))(token);
  if ("problem" in m) return { problem: m.message };
  return { student: (await db.query.students.findFirst({ where: eq(students.id, m.student.id) }))! };
}

export async function studentProfile(studentId: string) {
  const [s] = await db.select({
    id: students.id, usn: students.usn, name: students.name, active: students.active, createdAt: students.createdAt,
    sectionId: sections.id, sectionName: sections.name, yearLabel: academicYears.label,
  }).from(students)
    .innerJoin(sections, eq(sections.id, students.sectionId))
    .innerJoin(academicYears, eq(academicYears.id, sections.academicYearId))
    .where(eq(students.id, studentId));
  if (!s) throw notFound("Student");

  const subjectsStats = await attendanceStats({ studentIds: [studentId] });
  const sessions = await db.select({
    sessionId: classSessions.id, date: classSessions.date, slot: classSessions.slot, sessionStatus: classSessions.status,
    subjectCode: subjects.code, subjectName: subjects.name, status: attendanceRecords.status, corrected: attendanceRecords.corrected,
  }).from(classSessions)
    .innerJoin(sectionSubjects, eq(sectionSubjects.id, classSessions.sectionSubjectId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .leftJoin(attendanceRecords, and(eq(attendanceRecords.sessionId, classSessions.id), eq(attendanceRecords.studentId, studentId)))
    .where(eq(sectionSubjects.sectionId, s.sectionId))
    .orderBy(desc(classSessions.date), asc(subjects.code), asc(classSessions.slot));

  const marks = await db.select({
    assessmentId: assessments.id, category: assessments.category, name: assessments.name, maxMarks: assessments.maxMarks, date: assessments.date,
    subjectCode: subjects.code, subjectName: subjects.name, score: markRecords.score, corrected: markRecords.corrected,
  }).from(assessments)
    .innerJoin(sectionSubjects, eq(sectionSubjects.id, assessments.sectionSubjectId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .leftJoin(markRecords, and(eq(markRecords.assessmentId, assessments.id), eq(markRecords.studentId, studentId)))
    .where(eq(sectionSubjects.sectionId, s.sectionId))
    .orderBy(asc(subjects.code), asc(assessments.createdAt));

  const history = await db.select().from(auditEvents).where(eq(auditEvents.studentId, studentId)).orderBy(desc(auditEvents.createdAt)).limit(100);

  return {
    student: s,
    attendance: { subjects: subjectsStats, overall: overall(subjectsStats) },
    sessions: sessions.map((r) => ({ ...r, status: r.sessionStatus !== "conducted" ? ("cancelled" as const) : (r.status ?? null) })),
    marks: marks.map((m) => {
      const score = m.score === null ? null : Number(m.score);
      return { ...m, score, percent: score === null ? null : percent(score, m.maxMarks) };
    }),
    history,
  };
}
export type StudentProfile = Awaited<ReturnType<typeof studentProfile>>;

export async function dashboard() {
  const [counts] = await db.select({
    students: sql<number>`(select count(*) from ${students} where ${students.active})`.mapWith(Number),
    sessions: sql<number>`(select count(*) from ${classSessions} where ${classSessions.status} = 'conducted')`.mapWith(Number),
    assessments: sql<number>`(select count(*) from ${assessments})`.mapWith(Number),
    marks: sql<number>`(select count(*) from ${markRecords})`.mapWith(Number),
  }).from(sql`(select 1) as one`);
  const recent = await db.select({
    id: auditEvents.id, action: auditEvents.action, source: auditEvents.source, after: auditEvents.after, createdAt: auditEvents.createdAt,
    studentUsn: students.usn, studentName: students.name,
  }).from(auditEvents).leftJoin(students, eq(students.id, auditEvents.studentId)).orderBy(desc(auditEvents.createdAt)).limit(12);
  return { counts, recent };
}

/** Per-day totals for the last 14 days ending on `end` (YYYY-MM-DD), oldest first. Only conducted classes count. */
export async function dashboardTrend(end: string) {
  const rows = await db.execute<{ day: string; classes: number; present: number; marked: number; marks: number }>(sql`
    select to_char(d, 'YYYY-MM-DD') as day,
      (select count(*) from ${classSessions} s where s.date = d::date and s.status = 'conducted')::int as classes,
      (select count(*) from ${attendanceRecords} r join ${classSessions} s on s.id = r.session_id
         where s.date = d::date and s.status = 'conducted' and r.status = 'present')::int as present,
      (select count(*) from ${attendanceRecords} r join ${classSessions} s on s.id = r.session_id
         where s.date = d::date and s.status = 'conducted')::int as marked,
      (select count(*) from ${markRecords} m where (m.created_at at time zone ${process.env.APP_TIMEZONE || "Asia/Kolkata"})::date = d::date)::int as marks
    from generate_series(${end}::date - 13, ${end}::date, interval '1 day') d order by d`);
  const sources = await db.select({ source: classSessions.source, n: sql<number>`count(*)`.mapWith(Number) })
    .from(classSessions).where(eq(classSessions.status, "conducted")).groupBy(classSessions.source);
  return { days: rows.rows, sources };
}
