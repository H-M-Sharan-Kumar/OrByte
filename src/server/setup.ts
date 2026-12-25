import ExcelJS from "exceljs";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { academicYears, sectionSubjects, sections, students, subjects } from "@/db/schema";
import { type Actor, audit, badRequest, conflict, isUniqueViolation, notFound } from "./core";
import { normalizeUsn, suffix } from "./identity";

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const USN_SHAPE = /^[A-Z0-9]{5,20}$/;

async function unique<T>(work: Promise<T>, message: string) {
  try {
    return await work;
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("duplicate", message);
    throw e;
  }
}

export async function currentYear() {
  return db.query.academicYears.findFirst({ where: eq(academicYears.isCurrent, true) });
}

/** Everything the Academic Setup screen and the WhatsApp pickers need, for the current academic year. */
export async function getSetup() {
  const years = await db.select().from(academicYears).orderBy(asc(academicYears.label));
  const year = years.find((y) => y.isCurrent) ?? null;
  const sectionRows = year
    ? await db.select({ id: sections.id, name: sections.name, usnFrom: sections.usnFrom, usnTo: sections.usnTo, students: count(students.id) })
      .from(sections)
      .leftJoin(students, and(eq(students.sectionId, sections.id), eq(students.active, true)))
      .where(eq(sections.academicYearId, year.id))
      .groupBy(sections.id)
      .orderBy(asc(sections.name))
    : [];
  const subjectRows = await db.select().from(subjects).orderBy(asc(subjects.code));
  const links = sectionRows.length
    ? await db.select({ id: sectionSubjects.id, sectionId: sectionSubjects.sectionId, subjectId: sectionSubjects.subjectId })
      .from(sectionSubjects).where(inArray(sectionSubjects.sectionId, sectionRows.map((s) => s.id)))
    : [];
  const byId = new Map(subjectRows.map((s) => [s.id, s]));
  return {
    years,
    year,
    subjects: subjectRows,
    sections: sectionRows.map((s) => ({
      ...s,
      subjects: links.filter((l) => l.sectionId === s.id)
        .map((l) => ({ sectionSubjectId: l.id, ...byId.get(l.subjectId)! }))
        .sort((a, b) => a.code.localeCompare(b.code)),
    })),
  };
}
export type Setup = Awaited<ReturnType<typeof getSetup>>;

export async function createYear(actor: Actor, label: string, makeCurrent: boolean) {
  label = clean(label);
  if (!label || label.length > 40) throw badRequest("Enter an academic year label, for example 2026-27.");
  return db.transaction(async (tx) => {
    if (makeCurrent) await tx.update(academicYears).set({ isCurrent: false });
    const [row] = await unique(tx.insert(academicYears).values({ label, isCurrent: makeCurrent }).returning(), `Academic year ${label} already exists.`);
    await audit(tx, actor, { action: "year.create", entityType: "academic_year", entityId: row.id, after: row });
    return row;
  });
}

export async function setCurrentYear(actor: Actor, yearId: string) {
  return db.transaction(async (tx) => {
    const year = await tx.query.academicYears.findFirst({ where: eq(academicYears.id, yearId) });
    if (!year) throw notFound("Academic year");
    await tx.update(academicYears).set({ isCurrent: false });
    await tx.update(academicYears).set({ isCurrent: true }).where(eq(academicYears.id, yearId));
    await audit(tx, actor, { action: "year.set_current", entityType: "academic_year", entityId: yearId });
  });
}

export async function createSection(actor: Actor, name: string) {
  name = clean(name);
  if (!name || name.length > 40) throw badRequest("Enter a section name.");
  const year = await currentYear();
  if (!year) throw badRequest("Create the academic year first.");
  const [row] = await unique(db.insert(sections).values({ academicYearId: year.id, name }).returning(), `Section ${name} already exists in ${year.label}.`);
  await audit(db, actor, { action: "section.create", entityType: "section", entityId: row.id, after: row });
  return row;
}

export async function renameSection(actor: Actor, sectionId: string, name: string) {
  name = clean(name);
  if (!name || name.length > 40) throw badRequest("Enter a section name.");
  const [row] = await unique(db.update(sections).set({ name }).where(eq(sections.id, sectionId)).returning(), `Section ${name} already exists.`);
  if (!row) throw notFound("Section");
  await audit(db, actor, { action: "section.rename", entityType: "section", entityId: sectionId, after: { name } });
  return row;
}

export async function createSubject(actor: Actor, code: string, name: string) {
  code = clean(code).toUpperCase();
  name = clean(name);
  if (!code || code.length > 20 || !name || name.length > 120) throw badRequest("Enter the subject code and name.");
  const [row] = await unique(db.insert(subjects).values({ code, name }).returning(), `Subject code ${code} already exists.`);
  await audit(db, actor, { action: "subject.create", entityType: "subject", entityId: row.id, after: row });
  return row;
}

export async function assignSubject(actor: Actor, sectionId: string, subjectId: string) {
  try {
    const [row] = await db.insert(sectionSubjects).values({ sectionId, subjectId }).returning();
    await audit(db, actor, { action: "subject.assign", entityType: "section_subject", entityId: row.id, after: row });
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict("duplicate", "This subject is already assigned to the section.");
    throw badRequest("Choose an existing section and subject.");
  }
}

/** Resolves a section+subject pair the way every attendance and marks call needs it, or throws. */
/** Optional USN suffix range (e.g. 1–65, or 207 onwards with no end) used to flag roster rows that look like they belong to another section. */
export async function setSectionRange(actor: Actor, sectionId: string, usnFrom: number | null, usnTo: number | null) {
  if (usnFrom === null && usnTo !== null) throw badRequest("Give the first USN number of the range.");
  if (usnFrom !== null && usnTo !== null && usnFrom > usnTo) throw badRequest("The range must start before it ends.");
  const [row] = await db.update(sections).set({ usnFrom, usnTo }).where(eq(sections.id, sectionId)).returning();
  if (!row) throw notFound("Section");
  await audit(db, actor, { action: "section.range", entityType: "section", entityId: sectionId, after: { usnFrom, usnTo } });
  return row;
}

export async function classInfo(sectionSubjectId: string) {
  const [row] = await db.select({
    sectionSubjectId: sectionSubjects.id, sectionId: sections.id, sectionName: sections.name,
    subjectId: subjects.id, subjectCode: subjects.code, subjectName: subjects.name,
  }).from(sectionSubjects)
    .innerJoin(sections, eq(sections.id, sectionSubjects.sectionId))
    .innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId))
    .where(eq(sectionSubjects.id, sectionSubjectId));
  if (!row) throw notFound("Section subject");
  return row;
}
export type ClassInfo = Awaited<ReturnType<typeof classInfo>>;

export const roster = (sectionId: string) =>
  db.select({ id: students.id, usn: students.usn, name: students.name }).from(students)
    .where(and(eq(students.sectionId, sectionId), eq(students.active, true))).orderBy(asc(students.usn));

// ---------- Roster import ----------

export type RosterRow = { usn: string; name: string };

/** Accepts "USN, Name", "USN<TAB>Name" or "USN Name" per line; a header line mentioning USN is skipped. */
export function parseRosterText(text: string): RosterRow[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .filter((l, i) => !(i === 0 && /\busn\b/i.test(l)))
    .map((line) => {
      const m = line.match(/^([^,\t;]+?)\s*[,\t;]\s*(.+)$/) ?? line.match(/^(\S+)\s+(.+)$/);
      return m ? { usn: m[1], name: m[2] } : { usn: line.replace(/[,\t;]+$/, ""), name: "" };
    });
}

/** Reads the first sheet of an .xlsx or a .csv file; columns are found by header names USN and Name. */
export async function parseRosterFile(data: Buffer, filename: string): Promise<RosterRow[]> {
  if (/\.csv$/i.test(filename)) return parseRosterText(data.toString("utf8"));
  if (!/\.xlsx$/i.test(filename)) throw badRequest("Upload an .xlsx or .csv file.");
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw badRequest("This file could not be read as an Excel workbook.");
  }
  const sheet = book.worksheets[0];
  if (!sheet) throw badRequest("The workbook has no sheets.");
  const header = (sheet.getRow(1).values as unknown[]).map((v) => String(v ?? "").trim().toLowerCase());
  const usnCol = header.findIndex((h) => h === "usn" || h.includes("usn"));
  const nameCol = header.findIndex((h) => h === "name" || h.includes("name"));
  if (usnCol < 1 || nameCol < 1) throw badRequest("The first row must have column headings USN and Name.");
  const rows: RosterRow[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const text = (c: number) => { const v = row.getCell(c).text; return v == null ? "" : String(v); };
    if (text(usnCol) || text(nameCol)) rows.push({ usn: text(usnCol), name: text(nameCol) });
  });
  return rows;
}

export async function previewRoster(sectionId: string, rows: RosterRow[]) {
  const section = await db.query.sections.findFirst({ where: eq(sections.id, sectionId) });
  if (!section) throw notFound("Section");
  if (rows.length > 1000) throw badRequest("Import at most 1000 students at a time.");
  const usns = rows.map((r) => normalizeUsn(r.usn)).filter(Boolean);
  const existing = usns.length
    ? await db.select({ usn: students.usn, name: students.name, sectionId: students.sectionId, active: students.active })
      .from(students).where(inArray(students.usn, usns))
    : [];
  const byUsn = new Map(existing.map((s) => [s.usn, s]));
  const seen = new Set<string>();
  const add: RosterRow[] = [];
  const update: (RosterRow & { from: string })[] = [];
  const unchanged: RosterRow[] = [];
  const rejected: (RosterRow & { reason: string })[] = [];
  for (const raw of rows) {
    const usn = normalizeUsn(raw.usn);
    const name = clean(raw.name);
    const reject = (reason: string) => rejected.push({ usn: raw.usn, name: raw.name, reason });
    if (!USN_SHAPE.test(usn)) reject("USN should be 5 to 20 letters and digits");
    else if (!name || name.length > 120) reject("Name is missing");
    else if (seen.has(usn)) reject("Listed more than once in this file");
    else {
      seen.add(usn);
      const found = byUsn.get(usn);
      if (found && found.sectionId !== sectionId) reject("This USN is already registered in another section");
      else if (!found) add.push({ usn, name });
      else if (found.name !== name || !found.active) update.push({ usn, name, from: found.name });
      else unchanged.push({ usn, name });
    }
  }
  // Suffix entry ("006") only works when the last three digits are unique in the section.
  const current = await roster(sectionId);
  const all = [...current.map((s) => s.usn), ...add.map((a) => a.usn)];
  const groups = Map.groupBy(all, suffix);
  const sharedSuffixes = [...groups].filter(([, g]) => g.length > 1).map(([k, g]) => ({ suffix: k, usns: g }));
  const n = (usn: string) => Number(suffix(usn));
  const outOfRange = section.usnFrom === null ? []
    : add.filter((r) => n(r.usn) < section.usnFrom! || (section.usnTo !== null && n(r.usn) > section.usnTo)).map((r) => r.usn);
  return { section: { id: section.id, name: section.name, usnFrom: section.usnFrom, usnTo: section.usnTo }, add, update, unchanged, rejected, sharedSuffixes, outOfRange };
}

export async function commitRoster(actor: Actor, sectionId: string, rows: RosterRow[]) {
  const preview = await previewRoster(sectionId, rows);
  if (!preview.add.length && !preview.update.length) return { ...preview, saved: 0 };
  await db.transaction(async (tx) => {
    if (preview.add.length) {
      const inserted = await tx.insert(students).values(preview.add.map((r) => ({ ...r, sectionId }))).returning();
      await audit(tx, actor, inserted.map((s) => ({ action: "student.create", entityType: "student", entityId: s.id, studentId: s.id, after: { usn: s.usn, name: s.name } })));
    }
    for (const r of preview.update) {
      const [s] = await tx.update(students).set({ name: r.name, active: true }).where(eq(students.usn, r.usn)).returning();
      await audit(tx, actor, { action: "student.update", entityType: "student", entityId: s.id, studentId: s.id, before: { name: r.from }, after: { name: r.name } });
    }
  });
  return { ...preview, saved: preview.add.length + preview.update.length };
}

export async function updateStudent(actor: Actor, studentId: string, patch: { name?: string; active?: boolean }) {
  const before = await db.query.students.findFirst({ where: eq(students.id, studentId) });
  if (!before) throw notFound("Student");
  const name = patch.name === undefined ? before.name : clean(patch.name);
  if (!name) throw badRequest("Name cannot be empty.");
  const [after] = await db.update(students).set({ name, active: patch.active ?? before.active }).where(eq(students.id, studentId)).returning();
  await audit(db, actor, { action: "student.update", entityType: "student", entityId: studentId, studentId, before: { name: before.name, active: before.active }, after: { name: after.name, active: after.active } });
  return after;
}
