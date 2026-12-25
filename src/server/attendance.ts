import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { attendanceRecords, classSessions, operations, sectionSubjects, sections, students, subjects } from "@/db/schema";
import { type Actor, audit, badRequest, conflict, fingerprint, formatDate, isDate, minutesFromNow, percent, today } from "./core";
import { type Issue, resolveAttendance, type Status } from "./identity";
import { classInfo, type ClassInfo, roster } from "./setup";
import { holidayOn, periodFor } from "./timetable";

/** What to do with roster students the faculty did not list. "ask" means: stop and make them choose. */
export type Unlisted = "ask" | "present" | "absent" | "leave";
export type AttendanceRequest = {
  sectionSubjectId: string;
  date: string;
  slot?: string;
  present: string[];
  absent: string[];
  unclear?: { token: string; note: string }[];
  unlisted: Unlisted;
  mediaId?: string;
  extracted?: unknown;
  /** The timetable period being recorded; its times become the slot. */
  timetableEntryId?: string;
};
type ClassKey = { sectionSubjectId: string; date: string; slot: string };
type StoredInput = ClassKey & { records: { studentId: string; status: Status }[]; timetableEntryId?: string | null };

export const OPERATION_MINUTES = 30;

function classKey(sectionSubjectId: string, date: string, slot = "", allowFuture = false): ClassKey {
  if (!isDate(date)) throw badRequest("Enter a valid date.");
  if (!allowFuture && date > today()) throw badRequest("Attendance cannot be recorded for a future date.");
  slot = slot.replace(/\s+/g, " ").trim();
  if (slot.length > 20) throw badRequest("Keep the class label under 20 characters.");
  return { sectionSubjectId, date, slot };
}

async function snapshot(tx: Tx | typeof db, key: ClassKey, rosterIds: string[]) {
  const session = await tx.query.classSessions.findFirst({
    where: and(eq(classSessions.sectionSubjectId, key.sectionSubjectId), eq(classSessions.date, key.date), eq(classSessions.slot, key.slot)),
  });
  const records = session
    ? await tx.select({ studentId: attendanceRecords.studentId, status: attendanceRecords.status })
      .from(attendanceRecords).where(eq(attendanceRecords.sessionId, session.id)).orderBy(asc(attendanceRecords.studentId))
    : [];
  return { session, records, hash: fingerprint({ status: session?.status ?? null, records, roster: rosterIds }) };
}

export type AttendancePreview = Awaited<ReturnType<typeof previewAttendance>>;

/** Validates and compares; saves nothing. A confirmable preview carries an operation id for confirmOperation. */
export async function previewAttendance(actor: Actor, req: AttendanceRequest) {
  const info = await classInfo(req.sectionSubjectId);
  const period = req.timetableEntryId ? await periodFor(req.timetableEntryId, info, req.date) : null;
  const key = classKey(req.sectionSubjectId, req.date, period?.slot ?? req.slot);
  const students = await roster(info.sectionId);
  if (!students.length) throw badRequest(`Section ${info.sectionName} has no students yet. Import the roster in Academic Setup first.`);
  const { marks, issues } = resolveAttendance(students, req);
  const snap = await snapshot(db, key, students.map((s) => s.id));
  const existing = new Map(snap.records.map((r) => [r.studentId, r.status]));

  const unresolved = students.filter((s) => !marks.has(s.id) && !existing.has(s.id));
  const fill = req.unlisted === "present" || req.unlisted === "absent" ? req.unlisted : null;
  if (fill) for (const s of unresolved) marks.set(s.id, fill);
  const needsDecision = req.unlisted === "ask" && unresolved.length > 0;
  if (!req.present.length && !req.absent.length && !fill && !(req.unclear?.length)) {
    issues.push({ type: "unmatched", token: "", message: "No students were listed.", blocking: true });
  }

  const rows = students.map((s) => {
    const before = existing.get(s.id) ?? null;
    return { studentId: s.id, usn: s.usn, name: s.name, before, after: marks.get(s.id) ?? before };
  });
  const changed = rows.filter((r) => r.after && r.after !== r.before);
  const corrections = changed.filter((r) => r.before);
  const restoring = !!snap.session && snap.session.status !== "conducted";
  if (restoring) issues.push({ type: "conflict", token: "", message: `This class was marked as ${snap.session!.status}. Saving will count it as conducted.`, blocking: false });
  const holiday = await holidayOn(key.date, info.sectionId);
  if (holiday) issues.push({ type: "conflict", token: "", message: `${formatDate(key.date)} is marked as a holiday (${holiday.label}). Save only if this class was actually held.`, blocking: false });
  const blocking = issues.some((i) => i.blocking);
  const canConfirm = !blocking && !needsDecision && (changed.length > 0 || restoring);

  let operationId: string | null = null;
  if (canConfirm) {
    const input: StoredInput = { ...key, timetableEntryId: period?.entry.id ?? null, records: changed.map((r) => ({ studentId: r.studentId, status: r.after! })) };
    const [op] = await db.insert(operations).values({
      facultyId: actor.facultyId, kind: "attendance", source: actor.source, input, extracted: req.extracted ?? null,
      baseHash: snap.hash, mediaId: req.mediaId ?? null, expiresAt: minutesFromNow(OPERATION_MINUTES),
    }).returning({ id: operations.id });
    operationId = op.id;
  }
  const by = (status: Status) => rows.filter((r) => r.after === status);
  return {
    operationId,
    canConfirm,
    class: { ...info, date: key.date, slot: key.slot },
    period: period ? { entryId: period.entry.id, label: period.entry.label, start: period.entry.start, end: period.entry.end } : null,
    existingSession: snap.session ? { id: snap.session.id, status: snap.session.status } : null,
    counts: { total: rows.length, present: by("present").length, absent: by("absent").length, unmarked: rows.filter((r) => !r.after).length },
    present: by("present").map(pick),
    absent: by("absent").map(pick),
    unmarked: rows.filter((r) => !r.after).map(pick),
    corrections: corrections.map((r) => ({ ...pick(r), from: r.before!, to: r.after! })),
    changedCount: changed.length,
    issues,
    needsDecision: needsDecision ? { unlistedCount: unresolved.length } : null,
    filledUnlisted: fill ? { status: fill, count: unresolved.length } : null,
  };
}
const pick = (r: { studentId: string; usn: string; name: string }) => ({ studentId: r.studentId, usn: r.usn, name: r.name });

export async function commitAttendance(tx: Tx, actor: Actor, op: typeof operations.$inferSelect) {
  const input = op.input as StoredInput;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`att:${input.sectionSubjectId}:${input.date}:${input.slot}`}))`);
  const info = await classInfo(input.sectionSubjectId);
  const current = await tx.select({ id: students.id }).from(students)
    .where(and(eq(students.sectionId, info.sectionId), eq(students.active, true))).orderBy(asc(students.usn));
  const snap = await snapshot(tx, input, current.map((s) => s.id));
  if (snap.hash !== op.baseHash) {
    throw conflict("stale", "Attendance for this class changed after the preview was made. Nothing was saved; please review it again.");
  }
  const [session] = await tx.insert(classSessions)
    .values({ sectionSubjectId: input.sectionSubjectId, date: input.date, slot: input.slot, source: op.source, timetableEntryId: input.timetableEntryId ?? null })
    .onConflictDoUpdate({
      target: [classSessions.sectionSubjectId, classSessions.date, classSessions.slot],
      set: { status: "conducted", rescheduledTo: null, timetableEntryId: sql`coalesce(excluded.timetable_entry_id, ${classSessions.timetableEntryId})`, updatedAt: new Date() },
    })
    .returning();
  if (snap.session && snap.session.status !== "conducted") {
    await audit(tx, actor, { action: "session.restore", entityType: "class_session", entityId: session.id, before: { status: snap.session.status }, after: { status: "conducted" }, operationId: op.id });
  }
  const before = new Map(snap.records.map((r) => [r.studentId, r.status]));
  if (input.records.length) {
    await tx.insert(attendanceRecords)
      .values(input.records.map((r) => ({ sessionId: session.id, studentId: r.studentId, status: r.status, source: op.source, actorId: actor.facultyId })))
      .onConflictDoUpdate({
        target: [attendanceRecords.sessionId, attendanceRecords.studentId],
        set: { status: sql`excluded.status`, source: sql`excluded.source`, actorId: sql`excluded.actor_id`, corrected: true, updatedAt: new Date() },
      });
    await audit(tx, actor, input.records.map((r) => ({
      action: before.has(r.studentId) ? "attendance.correct" : "attendance.record",
      entityType: "attendance", entityId: `${session.id}:${r.studentId}`, studentId: r.studentId,
      before: before.has(r.studentId) ? { status: before.get(r.studentId) } : null,
      after: { status: r.status, date: input.date, subject: info.subjectCode, slot: input.slot },
      operationId: op.id,
    })));
  }
  const counts = await sessionCounts(tx, session.id);
  return {
    kind: "attendance" as const,
    sessionId: session.id,
    saved: input.records.length,
    corrected: input.records.filter((r) => before.has(r.studentId)).length,
    ...counts,
    total: current.length,
    label: classLabel(info, input.date, input.slot),
  };
}

async function sessionCounts(tx: Tx | typeof db, sessionId: string) {
  const [row] = await tx.select({
    present: sql<number>`count(*) filter (where ${attendanceRecords.status} = 'present')`.mapWith(Number),
    absent: sql<number>`count(*) filter (where ${attendanceRecords.status} = 'absent')`.mapWith(Number),
  }).from(attendanceRecords).where(eq(attendanceRecords.sessionId, sessionId));
  return row;
}

export const classLabel = (info: Pick<ClassInfo, "sectionName" | "subjectCode" | "subjectName">, date: string, slot: string) =>
  `Section ${info.sectionName} · ${info.subjectCode} ${info.subjectName} · ${formatDate(date)}${slot ? ` (${slot})` : ""}`;

export type SessionStatus = "conducted" | "cancelled" | "rescheduled";
const RESCHEDULED_TO = /^(\d{4}-\d{2}-\d{2})(?: ([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d)?$/;

/**
 * Marks a class as not held — cancelled, or moved to another date/time — so it is excluded from every percentage,
 * or counts it again. Attendance records are kept either way. Cancelling or rescheduling may be done in advance.
 */
export async function setClassStatus(
  actor: Actor,
  key: { sectionSubjectId: string; date: string; slot?: string; timetableEntryId?: string; rescheduledTo?: string },
  status: SessionStatus,
) {
  const info = await classInfo(key.sectionSubjectId);
  const period = key.timetableEntryId ? await periodFor(key.timetableEntryId, info, key.date) : null;
  const k = classKey(key.sectionSubjectId, key.date, period?.slot ?? key.slot, status !== "conducted");
  const to = status === "rescheduled" ? (key.rescheduledTo ?? "").trim() : null;
  if (to !== null && (!RESCHEDULED_TO.test(to) || !isDate(to.slice(0, 10)))) throw badRequest("Enter the new date (and optionally the time) the class moved to.");
  if (to && to.slice(0, 10) === k.date && to.length === 10) throw badRequest("Choose a different date or give the new time.");
  return db.transaction(async (tx) => {
    const existing = await tx.query.classSessions.findFirst({
      where: and(eq(classSessions.sectionSubjectId, k.sectionSubjectId), eq(classSessions.date, k.date), eq(classSessions.slot, k.slot)),
    });
    if (!existing && status === "conducted") throw badRequest("There is no class recorded for this date to restore.");
    if (existing?.status === status && (existing.rescheduledTo ?? null) === to) return existing;
    const entryId = period?.entry.id ?? existing?.timetableEntryId ?? null;
    const [row] = existing
      ? await tx.update(classSessions).set({ status, rescheduledTo: to, timetableEntryId: entryId, updatedAt: new Date() }).where(eq(classSessions.id, existing.id)).returning()
      : await tx.insert(classSessions).values({ ...k, status, rescheduledTo: to, timetableEntryId: entryId, source: actor.source }).returning();
    await audit(tx, actor, {
      action: status === "cancelled" ? "session.cancel" : status === "rescheduled" ? "session.reschedule" : "session.restore", entityType: "class_session", entityId: row.id,
      before: existing ? { status: existing.status, rescheduledTo: existing.rescheduledTo } : null, after: { status, date: k.date, slot: k.slot, rescheduledTo: to },
    });
    return row;
  });
}

// ---------- Reading ----------

export async function listSessions(filter: { sectionId?: string; sectionSubjectId?: string; from?: string; to?: string; limit?: number }) {
  const where: SQL[] = [];
  if (filter.sectionSubjectId) where.push(eq(classSessions.sectionSubjectId, filter.sectionSubjectId));
  if (filter.sectionId) where.push(eq(sectionSubjects.sectionId, filter.sectionId));
  if (filter.from) where.push(gte(classSessions.date, filter.from));
  if (filter.to) where.push(lte(classSessions.date, filter.to));
  const rows = await db.select({
    id: classSessions.id, date: classSessions.date, slot: classSessions.slot, status: classSessions.status, rescheduledTo: classSessions.rescheduledTo,
    source: classSessions.source, updatedAt: classSessions.updatedAt,
    sectionSubjectId: sectionSubjects.id, sectionId: sections.id, sectionName: sections.name,
    subjectCode: subjects.code, subjectName: subjects.name,
    present: sql<number>`count(${attendanceRecords.studentId}) filter (where ${attendanceRecords.status} = 'present')`.mapWith(Number),
    absent: sql<number>`count(${attendanceRecords.studentId}) filter (where ${attendanceRecords.status} = 'absent')`.mapWith(Number),
    corrected: sql<number>`count(${attendanceRecords.studentId}) filter (where ${attendanceRecords.corrected})`.mapWith(Number),
    rosterSize: sql<number>`(select count(*) from ${students} where ${students.sectionId} = ${sections.id} and ${students.active})`.mapWith(Number),
  }).from(classSessions)
    .innerJoin(sectionSubjects, eq(sectionSubjects.id, classSessions.sectionSubjectId))
    .innerJoin(sections, eq(sections.id, sectionSubjects.sectionId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .leftJoin(attendanceRecords, eq(attendanceRecords.sessionId, classSessions.id))
    .where(and(...where))
    .groupBy(classSessions.id, sectionSubjects.id, sections.id, subjects.id)
    .orderBy(desc(classSessions.date), asc(sections.name), asc(subjects.code))
    .limit(filter.limit ?? 200);
  return rows.map((r) => ({ ...r, unmarked: Math.max(0, r.rosterSize - r.present - r.absent) }));
}

/** One class: every current roster student with their status (null = unmarked). */
export async function classSheet(key: { sectionSubjectId: string; date: string; slot?: string }) {
  if (!isDate(key.date)) throw badRequest("Enter a valid date.");
  const slot = (key.slot ?? "").trim();
  const info = await classInfo(key.sectionSubjectId);
  const session = await db.query.classSessions.findFirst({
    where: and(eq(classSessions.sectionSubjectId, key.sectionSubjectId), eq(classSessions.date, key.date), eq(classSessions.slot, slot)),
  });
  const records = session
    ? await db.select().from(attendanceRecords).where(eq(attendanceRecords.sessionId, session.id))
    : [];
  const byStudent = new Map(records.map((r) => [r.studentId, r]));
  const list = await roster(info.sectionId);
  return {
    class: { ...info, date: key.date, slot },
    session: session ? { id: session.id, status: session.status, rescheduledTo: session.rescheduledTo, source: session.source, updatedAt: session.updatedAt } : null,
    students: list.map((s) => {
      const r = byStudent.get(s.id);
      return { ...s, status: r?.status ?? null, corrected: r?.corrected ?? false, source: r?.source ?? null };
    }),
  };
}

/** Sessions held on a date for a section subject (more than one when slots are used). */
export async function sessionsOn(sectionSubjectId: string, date: string) {
  return db.select({ id: classSessions.id, slot: classSessions.slot, status: classSessions.status }).from(classSessions)
    .where(and(eq(classSessions.sectionSubjectId, sectionSubjectId), eq(classSessions.date, date))).orderBy(asc(classSessions.slot));
}

export type AttendanceStat = {
  studentId: string; sectionSubjectId: string; subjectCode: string; subjectName: string;
  conducted: number; present: number; absent: number; unmarked: number; percent: number | null;
};

/**
 * Per student and subject. Cancelled classes are excluded. Percentage = present / (present + absent):
 * classes where the student has no recorded status are reported as "unmarked", never assumed absent.
 */
export async function attendanceStats(filter: { studentIds?: string[]; sectionId?: string; sectionIds?: string[]; subjectId?: string; from?: string; to?: string }) {
  const join: SQL[] = [eq(classSessions.sectionSubjectId, sectionSubjects.id), eq(classSessions.status, "conducted")];
  if (filter.from) join.push(gte(classSessions.date, filter.from));
  if (filter.to) join.push(lte(classSessions.date, filter.to));
  const where: SQL[] = [];
  if (filter.studentIds) where.push(inArray(students.id, filter.studentIds.length ? filter.studentIds : ["00000000-0000-0000-0000-000000000000"]));
  if (filter.sectionId) where.push(eq(students.sectionId, filter.sectionId));
  if (filter.sectionIds) where.push(inArray(students.sectionId, filter.sectionIds.length ? filter.sectionIds : ["00000000-0000-0000-0000-000000000000"]));
  if (filter.subjectId) where.push(eq(sectionSubjects.subjectId, filter.subjectId));
  const rows = await db.select({
    studentId: students.id, sectionSubjectId: sectionSubjects.id, subjectCode: subjects.code, subjectName: subjects.name,
    conducted: sql<number>`count(${classSessions.id})`.mapWith(Number),
    present: sql<number>`count(${attendanceRecords.studentId}) filter (where ${attendanceRecords.status} = 'present')`.mapWith(Number),
    absent: sql<number>`count(${attendanceRecords.studentId}) filter (where ${attendanceRecords.status} = 'absent')`.mapWith(Number),
  }).from(students)
    .innerJoin(sectionSubjects, eq(sectionSubjects.sectionId, students.sectionId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .innerJoin(classSessions, and(...join))
    .leftJoin(attendanceRecords, and(eq(attendanceRecords.sessionId, classSessions.id), eq(attendanceRecords.studentId, students.id)))
    .where(and(...where))
    .groupBy(students.id, sectionSubjects.id, subjects.id)
    .orderBy(asc(subjects.code));
  return rows.map((r): AttendanceStat => ({ ...r, unmarked: r.conducted - r.present - r.absent, percent: percent(r.present, r.present + r.absent) }));
}

/** Overall = total present / total marked across subjects (never an average of percentages). */
export function overall(stats: Pick<AttendanceStat, "conducted" | "present" | "absent">[]) {
  const t = stats.reduce((a, s) => ({ conducted: a.conducted + s.conducted, present: a.present + s.present, absent: a.absent + s.absent }), { conducted: 0, present: 0, absent: 0 });
  return { ...t, unmarked: t.conducted - t.present - t.absent, percent: percent(t.present, t.present + t.absent) };
}

export type { Issue };
