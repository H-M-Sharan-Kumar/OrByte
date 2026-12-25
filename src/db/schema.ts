import { sql } from "drizzle-orm";
import {
  boolean, check, customType, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique,
  uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const id = () => uuid().primaryKey().defaultRandom();
const at = () => timestamp({ withTimezone: true });
const createdAt = () => at().notNull().defaultNow();

export const faculty = pgTable("faculty", {
  id: id(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  whatsappNumber: text().unique(), // digits only with country code, as Meta sends it
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
});

export const webSessions = pgTable("web_sessions", {
  tokenHash: text().primaryKey(),
  facultyId: uuid().notNull().references(() => faculty.id, { onDelete: "cascade" }),
  expiresAt: at().notNull(),
});

/** One live password-reset code per faculty member, requested from their registered WhatsApp number. */
export const passwordResets = pgTable("password_resets", {
  facultyId: uuid().primaryKey().references(() => faculty.id, { onDelete: "cascade" }),
  codeHash: text().notNull(),
  expiresAt: at().notNull(),
  attempts: integer().notNull().default(0),
});

export const rateLimits = pgTable("rate_limits", {
  key: text().primaryKey(),
  count: integer().notNull(),
  resetAt: at().notNull(),
});

export const academicYears = pgTable("academic_years", {
  id: id(),
  label: text().notNull().unique(),
  isCurrent: boolean().notNull().default(false),
}, (t) => [uniqueIndex("one_current_year").on(t.isCurrent).where(sql`${t.isCurrent}`)]);

export const sections = pgTable("sections", {
  id: id(),
  academicYearId: uuid().notNull().references(() => academicYears.id),
  name: text().notNull(),
  usnFrom: integer(), // USN suffix range for this section (e.g. 1–65), used to flag roster rows that look misplaced
  usnTo: integer(),
}, (t) => [unique("section_name_per_year").on(t.academicYearId, t.name)]);

export const students = pgTable("students", {
  id: id(),
  usn: text().notNull().unique(),
  name: text().notNull(),
  sectionId: uuid().notNull().references(() => sections.id),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index("students_section").on(t.sectionId)]);

export const subjects = pgTable("subjects", {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
});

export const sectionSubjects = pgTable("section_subjects", {
  id: id(),
  sectionId: uuid().notNull().references(() => sections.id),
  subjectId: uuid().notNull().references(() => subjects.id),
}, (t) => [unique("subject_once_per_section").on(t.sectionId, t.subjectId)]);

export const mediaFiles = pgTable("media_files", {
  id: id(),
  facultyId: uuid().notNull().references(() => faculty.id),
  sha256: text().notNull(),
  mime: text().notNull(),
  data: bytea().notNull(), // original upload, never rewritten
  createdAt: createdAt(),
});

/** A validated but unsaved change. Nothing reaches attendance or marks until one of these is confirmed. */
export const operations = pgTable("operations", {
  id: id(),
  facultyId: uuid().notNull().references(() => faculty.id),
  kind: text().$type<"attendance" | "marks">().notNull(),
  source: text().$type<Source>().notNull(),
  status: text().$type<"pending" | "confirmed" | "cancelled">().notNull().default("pending"),
  input: jsonb().$type<unknown>().notNull(),
  extracted: jsonb().$type<unknown>(), // raw image reading, kept apart from what the faculty confirmed
  baseHash: text().notNull(), // fingerprint of the saved data the preview was compared against
  result: jsonb().$type<unknown>(),
  mediaId: uuid().references(() => mediaFiles.id, { onDelete: "set null" }),
  expiresAt: at().notNull(),
  createdAt: createdAt(),
}, (t) => [index("operations_pending").on(t.facultyId, t.status)]);

/**
 * One version of a section's timetable. Drafts are editable; publishing fixes the effective dates and closes the
 * previous version, so old entries (and the attendance sessions that point at them) are never rewritten.
 */
export const timetables = pgTable("timetables", {
  id: id(),
  sectionId: uuid().notNull().references(() => sections.id),
  semester: text().notNull(),
  room: text(), // classroom as printed
  status: text().$type<"draft" | "published">().notNull().default("draft"),
  effectiveFrom: date({ mode: "string" }),
  effectiveTo: date({ mode: "string" }),
  sourceNote: text(),
  basedOnId: uuid(),
  publishedAt: at(),
  createdAt: createdAt(),
}, (t) => [index("timetables_section").on(t.sectionId, t.status)]);

export type EntryOption = { subjectCode: string; group?: string; staff?: string };
export const timetableEntries = pgTable("timetable_entries", {
  id: id(),
  timetableId: uuid().notNull().references(() => timetables.id, { onDelete: "cascade" }),
  day: integer().notNull(), // 1 = Monday … 7 = Sunday
  start: text().notNull(), // HH:MM
  end: text().notNull(),
  label: text().notNull(), // as printed
  kind: text().$type<"class" | "lab_rotation" | "activity">().notNull(),
  options: jsonb().$type<EntryOption[]>().notNull().default([]), // subjects attendance can be recorded for
  staff: text(),
  room: text(),
  needsReview: boolean().notNull().default(false),
  reviewNote: text(),
  verifiedAt: at(),
}, (t) => [
  index("entries_timetable_day").on(t.timetableId, t.day),
  check("entry_day", sql`${t.day} between 1 and 7`),
  check("entry_time", sql`${t.start} < ${t.end}`),
]);

export const holidays = pgTable("holidays", {
  id: id(),
  date: date({ mode: "string" }).notNull(),
  sectionId: uuid().references(() => sections.id), // null = every section
  label: text().notNull(),
  createdAt: createdAt(),
}, (t) => [unique("holiday_once").on(t.date, t.sectionId).nullsNotDistinct()]);

export const classSessions = pgTable("class_sessions", {
  id: id(),
  sectionSubjectId: uuid().notNull().references(() => sectionSubjects.id),
  date: date({ mode: "string" }).notNull(),
  slot: text().notNull().default(""), // "" = the only class that day; timetable periods use "HH:MM-HH:MM"
  status: text().$type<"conducted" | "cancelled" | "rescheduled">().notNull().default("conducted"),
  timetableEntryId: uuid().references(() => timetableEntries.id, { onDelete: "set null" }),
  rescheduledTo: text(), // "YYYY-MM-DD HH:MM-HH:MM" when status is rescheduled
  source: text().$type<Source>().notNull(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
}, (t) => [unique("session_once").on(t.sectionSubjectId, t.date, t.slot), index("sessions_date").on(t.date)]);

export const attendanceRecords = pgTable("attendance_records", {
  sessionId: uuid().notNull().references(() => classSessions.id, { onDelete: "cascade" }),
  studentId: uuid().notNull().references(() => students.id),
  status: text().$type<"present" | "absent">().notNull(),
  source: text().$type<Source>().notNull(),
  corrected: boolean().notNull().default(false),
  actorId: uuid().notNull().references(() => faculty.id),
  createdAt: createdAt(),
  updatedAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.sessionId, t.studentId] }),
  index("attendance_student").on(t.studentId),
  check("attendance_status", sql`${t.status} in ('present','absent')`),
]);

export const assessments = pgTable("assessments", {
  id: id(),
  sectionSubjectId: uuid().notNull().references(() => sectionSubjects.id),
  category: text().$type<Category>().notNull(),
  name: text().notNull(),
  maxMarks: numeric({ precision: 7, scale: 2, mode: "number" }).notNull(),
  date: date({ mode: "string" }),
  createdAt: createdAt(),
}, (t) => [unique("assessment_name").on(t.sectionSubjectId, t.name), check("max_positive", sql`${t.maxMarks} > 0`)]);

export const markRecords = pgTable("mark_records", {
  assessmentId: uuid().notNull().references(() => assessments.id),
  studentId: uuid().notNull().references(() => students.id),
  score: numeric({ precision: 7, scale: 2, mode: "number" }).notNull(),
  source: text().$type<Source>().notNull(),
  corrected: boolean().notNull().default(false),
  actorId: uuid().notNull().references(() => faculty.id),
  createdAt: createdAt(),
  updatedAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.assessmentId, t.studentId] }),
  index("marks_student").on(t.studentId),
  check("score_positive", sql`${t.score} >= 0`),
]);

export const auditEvents = pgTable("audit_events", {
  id: id(),
  facultyId: uuid().references(() => faculty.id),
  action: text().notNull(),
  entityType: text().notNull(),
  entityId: text().notNull(),
  studentId: uuid().references(() => students.id),
  source: text().$type<Source>().notNull(),
  before: jsonb().$type<unknown>(),
  after: jsonb().$type<unknown>(),
  operationId: uuid().references(() => operations.id),
  createdAt: createdAt(),
}, (t) => [index("audit_student").on(t.studentId), index("audit_time").on(t.createdAt)]);

export const reportJobs = pgTable("report_jobs", {
  id: id(),
  facultyId: uuid().notNull().references(() => faculty.id),
  request: jsonb().$type<ReportRequest>().notNull(),
  source: text().$type<Source>().notNull(),
  status: text().$type<"queued" | "running" | "ready" | "failed">().notNull().default("queued"),
  filename: text(),
  file: bytea(),
  error: text(),
  attempts: integer().notNull().default(0),
  startedAt: at(),
  createdAt: createdAt(),
});

export const waEvents = pgTable("wa_events", {
  id: id(),
  waMessageId: text().notNull().unique(), // replay protection
  facultyId: uuid().notNull().references(() => faculty.id),
  type: text().notNull(),
  payload: jsonb().$type<{ text?: string; replyId?: string; mediaId?: string; mime?: string }>().notNull(),
  mediaId: uuid().references(() => mediaFiles.id, { onDelete: "set null" }),
  status: text().$type<"received" | "processing" | "done" | "failed">().notNull().default("received"),
  attempts: integer().notNull().default(0),
  lockedAt: at(),
  sentAt: at().notNull(),
  createdAt: createdAt(),
}, (t) => [index("wa_events_open").on(t.status, t.sentAt)]);

export const waConversations = pgTable("wa_conversations", {
  facultyId: uuid().primaryKey().references(() => faculty.id, { onDelete: "cascade" }),
  step: text().notNull().default("menu"),
  data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  expiresAt: at().notNull(),
});

export const waOutbox = pgTable("wa_outbox", {
  id: id(),
  facultyId: uuid().notNull().references(() => faculty.id),
  to: text().notNull(),
  message: jsonb().$type<OutboundMessage>().notNull(),
  reportId: uuid().references(() => reportJobs.id),
  status: text().$type<"pending" | "sending" | "sent" | "failed">().notNull().default("pending"),
  attempts: integer().notNull().default(0),
  nextAttemptAt: createdAt(),
  waMessageId: text(),
  error: text(),
  seq: integer().notNull().generatedAlwaysAsIdentity(),
  createdAt: createdAt(),
}, (t) => [index("outbox_open").on(t.status, t.nextAttemptAt)]);

export const integrationErrors = pgTable("integration_errors", {
  id: id(),
  origin: text().notNull(),
  message: text().notNull(),
  createdAt: createdAt(),
});

export type Source = "website" | "website_image" | "whatsapp_text" | "whatsapp_image";
export const CATEGORIES = {
  ia1: "IA 1", ia2: "IA 2", ia3: "IA 3", assignment: "Assignment", practical: "Practical", semester: "Semester Examination",
} as const;
export type Category = keyof typeof CATEGORIES;
export type ReportRequest = {
  type: "attendance" | "marks" | "complete";
  scope: "student" | "section" | "all";
  studentId?: string;
  sectionId?: string;
  subjectId?: string;
  from?: string;
  to?: string;
};
export type Option = { id: string; title: string; description?: string };
export type OutboundMessage =
  | { kind: "text"; text: string }
  | { kind: "buttons"; text: string; options: Option[] }
  | { kind: "list"; text: string; button: string; options: Option[] }
  | { kind: "document"; caption: string; filename: string };
