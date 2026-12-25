import { and, asc, eq, inArray, max, sql, type SQL } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { assessments, CATEGORIES, type Category, markRecords, operations, sectionSubjects, sections, students, subjects } from "@/db/schema";
import { type Actor, audit, badRequest, conflict, fingerprint, isDate, isUniqueViolation, minutesFromNow, notFound, today } from "./core";
import { type MarkRow, resolveMarks } from "./identity";
import { OPERATION_MINUTES } from "./attendance";
import { classInfo, roster } from "./setup";

export const categoryLabel = (c: Category) => CATEGORIES[c];
export const isCategory = (c: string): c is Category => c in CATEGORIES;

async function getAssessment(assessmentId: string) {
  const a = await db.query.assessments.findFirst({ where: eq(assessments.id, assessmentId) });
  if (!a) throw notFound("Assessment");
  return { ...a, class: await classInfo(a.sectionSubjectId) };
}

function checkMax(maxMarks: number) {
  if (!Number.isFinite(maxMarks) || maxMarks <= 0 || maxMarks > 1000 || Math.round(maxMarks * 100) !== maxMarks * 100) {
    throw badRequest("Maximum marks must be a positive number with at most two decimals.");
  }
}

export async function createAssessment(actor: Actor, input: { sectionSubjectId: string; category: string; name?: string; maxMarks: number; date?: string | null }) {
  if (!isCategory(input.category)) throw badRequest("Choose an assessment category.");
  checkMax(input.maxMarks);
  if (input.date && (!isDate(input.date) || input.date > today())) throw badRequest("Enter a valid assessment date (not in the future).");
  await classInfo(input.sectionSubjectId);
  const name = (input.name ?? "").replace(/\s+/g, " ").trim() || CATEGORIES[input.category];
  if (name.length > 60) throw badRequest("Keep the assessment name under 60 characters.");
  try {
    const [row] = await db.insert(assessments).values({ sectionSubjectId: input.sectionSubjectId, category: input.category, name, maxMarks: input.maxMarks, date: input.date || null }).returning();
    await audit(db, actor, { action: "assessment.create", entityType: "assessment", entityId: row.id, after: row });
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("duplicate", `An assessment named "${name}" already exists for this subject.`);
    throw e;
  }
}

/** Maximum marks can change only while no saved score is above the new maximum. */
export async function updateAssessment(actor: Actor, assessmentId: string, patch: { maxMarks?: number; date?: string | null; name?: string }) {
  const before = await getAssessment(assessmentId);
  if (patch.maxMarks !== undefined) {
    checkMax(patch.maxMarks);
    const [{ top }] = await db.select({ top: max(markRecords.score) }).from(markRecords).where(eq(markRecords.assessmentId, assessmentId));
    if (top !== null && Number(top) > patch.maxMarks) throw badRequest(`A saved score of ${top} is above ${patch.maxMarks}. Correct that score first.`);
  }
  if (patch.date && (!isDate(patch.date) || patch.date > today())) throw badRequest("Enter a valid assessment date (not in the future).");
  const name = patch.name?.replace(/\s+/g, " ").trim();
  try {
    const [row] = await db.update(assessments).set({
      maxMarks: patch.maxMarks ?? before.maxMarks, date: patch.date === undefined ? before.date : patch.date || null, name: name || before.name,
    }).where(eq(assessments.id, assessmentId)).returning();
    await audit(db, actor, { action: "assessment.update", entityType: "assessment", entityId: assessmentId, before: { maxMarks: before.maxMarks, date: before.date, name: before.name }, after: { maxMarks: row.maxMarks, date: row.date, name: row.name } });
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("duplicate", "Another assessment for this subject already has that name.");
    throw e;
  }
}

export async function listAssessments(filter: { sectionId?: string; sectionSubjectId?: string }) {
  const where: SQL[] = [];
  if (filter.sectionId) where.push(eq(sectionSubjects.sectionId, filter.sectionId));
  if (filter.sectionSubjectId) where.push(eq(assessments.sectionSubjectId, filter.sectionSubjectId));
  return db.select({
    id: assessments.id, category: assessments.category, name: assessments.name, maxMarks: assessments.maxMarks, date: assessments.date,
    sectionSubjectId: sectionSubjects.id, sectionId: sections.id, sectionName: sections.name, subjectCode: subjects.code, subjectName: subjects.name,
    entered: sql<number>`(select count(*) from ${markRecords} where ${markRecords.assessmentId} = ${assessments.id})`.mapWith(Number),
    rosterSize: sql<number>`(select count(*) from ${students} where ${students.sectionId} = ${sections.id} and ${students.active})`.mapWith(Number),
  }).from(assessments)
    .innerJoin(sectionSubjects, eq(sectionSubjects.id, assessments.sectionSubjectId))
    .innerJoin(sections, eq(sections.id, sectionSubjects.sectionId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .where(and(...where))
    .orderBy(asc(sections.name), asc(subjects.code), asc(assessments.createdAt));
}

/** "006 - 18", "006: 18", "3BR25AI006 18" ... one student per line (commas also separate entries). */
export function parseMarkLines(text: string): { rows: MarkRow[]; unreadable: string[] } {
  const rows: MarkRow[] = [];
  const unreadable: string[] = [];
  for (const raw of text.split(/\r?\n|,(?=\s*[A-Za-z0-9]+\s*[-:=\s]\s*-?\d)/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z0-9]+)\s*(?:[-:=]|\s)\s*(\S+)$/);
    if (m) rows.push({ token: m[1], score: m[2] });
    else unreadable.push(line);
  }
  return { rows, unreadable };
}

async function marksSnapshot(tx: Tx | typeof db, assessmentId: string, studentIds: string[]) {
  const rows = studentIds.length
    ? await tx.select({ studentId: markRecords.studentId, score: markRecords.score }).from(markRecords)
      .where(and(eq(markRecords.assessmentId, assessmentId), inArray(markRecords.studentId, studentIds))).orderBy(asc(markRecords.studentId))
    : [];
  return { rows, hash: (maxMarks: number) => fingerprint({ rows: rows.map((r) => [r.studentId, Number(r.score)]), maxMarks }) };
}

export type MarksPreview = Awaited<ReturnType<typeof previewMarks>>;

export async function previewMarks(actor: Actor, input: { assessmentId: string; rows?: MarkRow[]; text?: string }) {
  const a = await getAssessment(input.assessmentId);
  const parsed = input.text !== undefined ? parseMarkLines(input.text) : { rows: input.rows ?? [], unreadable: [] };
  if (parsed.rows.length > 1000) throw badRequest("Enter at most 1000 rows at a time.");
  const list = await roster(a.class.sectionId);
  const { accepted, rejected } = resolveMarks(list, parsed.rows, a.maxMarks);
  for (const line of parsed.unreadable) rejected.push({ token: line, score: "", message: 'Could not read this line. Use the form "006 - 18".' });
  const ids = [...accepted.keys()];
  const snap = await marksSnapshot(db, a.id, ids);
  const before = new Map(snap.rows.map((r) => [r.studentId, Number(r.score)]));
  const byId = new Map(list.map((s) => [s.id, s]));
  const rows = ids.map((id) => ({ studentId: id, usn: byId.get(id)!.usn, name: byId.get(id)!.name, score: accepted.get(id)!, before: before.get(id) ?? null }));
  const changed = rows.filter((r) => r.score !== r.before);
  let operationId: string | null = null;
  if (changed.length) {
    const [op] = await db.insert(operations).values({
      facultyId: actor.facultyId, kind: "marks", source: actor.source,
      input: { assessmentId: a.id, maxMarks: a.maxMarks, records: changed.map((r) => ({ studentId: r.studentId, score: r.score })) },
      baseHash: (await marksSnapshot(db, a.id, changed.map((r) => r.studentId))).hash(a.maxMarks),
      expiresAt: minutesFromNow(OPERATION_MINUTES),
    }).returning({ id: operations.id });
    operationId = op.id;
  }
  const [{ entered }] = await db.select({ entered: sql<number>`count(*)`.mapWith(Number) }).from(markRecords).where(eq(markRecords.assessmentId, a.id));
  const newOnes = changed.filter((r) => r.before === null).length;
  return {
    operationId,
    canConfirm: operationId !== null,
    assessment: { id: a.id, name: a.name, category: a.category, maxMarks: a.maxMarks, date: a.date, class: a.class },
    accepted: rows,
    unchanged: rows.length - changed.length,
    corrections: changed.filter((r) => r.before !== null),
    rejected,
    missingAfterSave: list.length - (entered + newOnes),
    rosterSize: list.length,
  };
}

export async function commitMarks(tx: Tx, actor: Actor, op: typeof operations.$inferSelect) {
  const input = op.input as { assessmentId: string; maxMarks: number; records: { studentId: string; score: number }[] };
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`marks:${input.assessmentId}`}))`);
  const [a] = await tx.select().from(assessments).where(eq(assessments.id, input.assessmentId)).for("update");
  if (!a) throw notFound("Assessment");
  const snap = await marksSnapshot(tx, a.id, input.records.map((r) => r.studentId));
  if (a.maxMarks !== input.maxMarks || snap.hash(a.maxMarks) !== op.baseHash) {
    throw conflict("stale", "These marks or the maximum changed after the preview was made. Nothing was saved; please review again.");
  }
  const active = await tx.select({ id: students.id }).from(students)
    .where(and(inArray(students.id, input.records.map((r) => r.studentId)), eq(students.active, true)));
  if (active.length !== input.records.length) throw conflict("stale", "A student in this list was removed from the roster. Nothing was saved; please review again.");
  const before = new Map(snap.rows.map((r) => [r.studentId, Number(r.score)]));
  await tx.insert(markRecords)
    .values(input.records.map((r) => ({ assessmentId: a.id, studentId: r.studentId, score: r.score, source: op.source, actorId: actor.facultyId })))
    .onConflictDoUpdate({
      target: [markRecords.assessmentId, markRecords.studentId],
      set: { score: sql`excluded.score`, source: sql`excluded.source`, actorId: sql`excluded.actor_id`, corrected: true, updatedAt: new Date() },
    });
  await audit(tx, actor, input.records.map((r) => ({
    action: before.has(r.studentId) ? "marks.correct" : "marks.record", entityType: "mark", entityId: `${a.id}:${r.studentId}`, studentId: r.studentId,
    before: before.has(r.studentId) ? { score: before.get(r.studentId) } : null, after: { score: r.score, assessment: a.name, max: a.maxMarks }, operationId: op.id,
  })));
  const info = await classInfo(a.sectionSubjectId);
  return { kind: "marks" as const, assessmentId: a.id, saved: input.records.length, corrected: input.records.filter((r) => before.has(r.studentId)).length, label: `Section ${info.sectionName} · ${info.subjectCode} · ${a.name} (out of ${a.maxMarks})` };
}

/** All current roster students with their score for one assessment (null = not entered). */
export async function assessmentSheet(assessmentId: string) {
  const a = await getAssessment(assessmentId);
  const scores = await db.select().from(markRecords).where(eq(markRecords.assessmentId, assessmentId));
  const byStudent = new Map(scores.map((s) => [s.studentId, s]));
  const list = await roster(a.class.sectionId);
  return {
    assessment: { id: a.id, name: a.name, category: a.category, maxMarks: a.maxMarks, date: a.date, class: a.class },
    students: list.map((s) => {
      const r = byStudent.get(s.id);
      return { ...s, score: r ? Number(r.score) : null, corrected: r?.corrected ?? false, source: r?.source ?? null };
    }),
  };
}
