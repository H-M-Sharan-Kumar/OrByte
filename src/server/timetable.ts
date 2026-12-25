/**
 * Timetables: one versioned schedule per section. The printed timetable is imported as-is (labels, codes, staff,
 * lab rotations); anything the source does not make explicit is flagged `needsReview` instead of being guessed.
 * A scheduled period is never treated as a conducted class: attendance sessions are created only on confirmation.
 */
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import {
  academicYears, classSessions, type EntryOption, holidays, sectionSubjects, sections, subjects, timetableEntries, timetables,
} from "@/db/schema";
import { type Actor, audit, badRequest, conflict, fingerprint, isDate, notFound, today } from "./core";

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export type Kind = "class" | "lab_rotation" | "activity";
export type EntryInput = {
  day: number; start: string; end: string; label: string; kind: Kind; options: EntryOption[];
  staff?: string | null; room?: string | null; needsReview?: boolean; reviewNote?: string | null;
};
export type TimetableIssue = { severity: "error" | "warning"; section?: string; day?: number; time?: string; message: string };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (t: string) => (t.length === 4 ? `0${t}` : t);
export const periodSlot = (e: { start: string; end: string }) => `${e.start}-${e.end}`;
/** 1 = Monday … 7 = Sunday. */
export const weekday = (date: string) => { const d = new Date(`${date}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** People named in an entry (its own staff and each lab's staff), split on " / " between names. */
export const staffNames = (e: { staff?: string | null; options: EntryOption[] }) =>
  [...new Set([e.staff, ...e.options.map((o) => o.staff)].filter(Boolean).flatMap((s) => s!.split(/\s+\/\s+/)).map((s) => s.trim()).filter(Boolean))];
const where = (sec: string | undefined, e: { day: number; start: string; end: string }) =>
  ({ section: sec, day: e.day, time: `${e.start}–${e.end}` });

// ---------- reading the supplied Markdown timetable ----------

export type ParsedSection = {
  name: string; heading: string; room: string | null; roomAmbiguous: boolean;
  subjects: { code: string | null; name: string; staff: string }[]; entries: EntryInput[]; notes: string[];
};
export type ParsedTimetable = {
  yearLabel: string | null; semester: string | null; effectiveFrom: string | null; source: string | null;
  sections: ParsedSection[]; problems: string[];
};

const EMPTY = new Set(["", "—", "–", "-"]);
const RANGE = /(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})/;
const TRAILING_RANGE = /^(.*?)\s*\((\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})\)\s*$/;
const row = (line: string) => line.trim().replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim().replace(/^`|`$/g, ""));
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const isRule = (cells: string[]) => cells.every((c) => /^:?-{3,}:?$/.test(c));

function classify(sec: ParsedSection, label: string, problems: string[]): Omit<EntryInput, "day" | "start" | "end"> {
  const find = (name: string) => sec.subjects.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  const parts = label.split(/\s+\/\s+/);
  if (parts.length > 1) {
    const labs = parts.map((p) => p.match(/^(.+?)\s*\(([A-Z]\d+)\)$/));
    if (labs.every(Boolean)) {
      const options = labs.map((m) => {
        const s = find(m![1]);
        if (!s?.code) problems.push(`Section ${sec.name}: "${m![1]}" in "${label}" is not in the section's subject list.`);
        return { subjectCode: s?.code ?? "", group: m![2], staff: s?.staff };
      });
      return {
        label, kind: "lab_rotation", options, staff: null, needsReview: true,
        reviewNote: `Lab rotation as printed (${parts.join(", ")}). The timetable does not say which students are in each group, so each lab is recorded separately.`,
      };
    }
    return { label, kind: "activity", options: [], staff: null, needsReview: true, reviewNote: `Printed as alternatives ("${label}"). Verify which one applies.` };
  }
  const s = find(label);
  if (s?.code) return { label, kind: "class", options: [{ subjectCode: s.code }], staff: s.staff };
  if (s) return { label, kind: "activity", options: [], staff: s.staff };
  return { label, kind: "activity", options: [], staff: null, needsReview: true, reviewNote: `"${label}" is not in this section's subject list, so it is kept as a non-teaching activity.` };
}

function buildEntries(sec: ParsedSection, header: string[], body: string[][], problems: string[]) {
  const cols = header.slice(1).map((h) => { const m = h.match(RANGE); return m ? { start: pad(m[1]), end: pad(m[2]) } : null; });
  cols.forEach((c, i) => { if (!c) problems.push(`Section ${sec.name}: column "${header[i + 1]}" has no time range.`); });
  for (const cells of body) {
    const day = DAYS.findIndex((d) => d.toLowerCase() === cells[0].toLowerCase()) + 1;
    if (!day) { problems.push(`Section ${sec.name}: "${cells[0]}" is not a day of the week.`); continue; }
    const rest = cells.slice(1);
    if (rest.some((c) => /no entry/i.test(c))) { sec.notes.push(`${DAYS[day - 1]}: no classes printed.`); continue; }
    let last: EntryInput | null = null;
    let lastExplicit = false;
    const mergedTo = new Map<EntryInput, string>();
    rest.forEach((raw, i) => {
      const col = cols[i];
      if (!col) return;
      const c = raw.trim();
      if (EMPTY.has(c) || /\(continued\)\s*$/i.test(c)) {
        if (!last || mins(last.end) >= mins(col.end)) return; // covered by an explicit range, or nothing before it
        if (/\(continued\)/i.test(c) || !lastExplicit) mergedTo.set(last, col.end);
        return;
      }
      const parts = c.split(/\s*;\s*/).filter(Boolean);
      for (const part of parts) {
        const m = part.match(TRAILING_RANGE);
        if (!m && parts.length > 1) problems.push(`Section ${sec.name}, ${DAYS[day - 1]}: "${part}" has no time of its own.`);
        const times = m ? { start: pad(m[2]), end: pad(m[3]) } : col;
        const entry: EntryInput = { day, ...times, ...classify(sec, m ? m[1] : part, problems) };
        sec.entries.push(entry);
        last = entry;
        lastExplicit = !!m;
      }
    });
    for (const [e, to] of mergedTo) {
      e.needsReview = true;
      e.reviewNote = [e.reviewNote, `Printed in a cell followed by blank column(s) up to ${to}. Recorded as ${e.start}–${e.end} as printed; verify whether it continues until ${to}.`].filter(Boolean).join(" ");
    }
  }
}

export function parseTimetableMarkdown(text: string): ParsedTimetable {
  const lines = text.split(/\r?\n/);
  const meta = (re: RegExp) => lines.map((l) => l.match(re)?.[1]).find(Boolean)?.trim().replace(/\.$/, "") ?? null;
  const year = meta(/^-\s*Academic year:\s*(.+)$/i)?.match(/(\d{4})\s*[–—-]\s*(\d{2,4})/);
  const wef = meta(/^-\s*Effective from[^:]*:\s*(\d{1,2}-\d{1,2}-\d{4})/i)?.split("-");
  const effectiveFrom = wef ? `${wef[2]}-${wef[1].padStart(2, "0")}-${wef[0].padStart(2, "0")}` : null;
  const out: ParsedTimetable = {
    yearLabel: year ? `${year[1]}-${year[2].slice(-2)}` : null,
    semester: meta(/^-\s*Semester:\s*([IVXLC]+)\b/i)?.toUpperCase() ?? null,
    effectiveFrom: effectiveFrom && isDate(effectiveFrom) ? effectiveFrom : null,
    source: meta(/^-\s*Source:\s*(.+)$/i)?.replace(/`/g, "") ?? null,
    sections: [], problems: [],
  };
  const grids = new Map<ParsedSection, { header: string[]; body: string[][] }>();
  let sec: ParsedSection | null = null;
  let table: "grid" | "subjects" | null = null;
  for (const line of lines) {
    const h = line.match(/^#\s+Section\s+(\S+)\s*[—–-]\s*(.+)$/i);
    if (h) {
      sec = { name: h[1], heading: h[2].trim(), room: null, roomAmbiguous: false, subjects: [], entries: [], notes: [] };
      out.sections.push(sec);
      table = null;
      continue;
    }
    if (/^#\s/.test(line)) { sec = null; table = null; continue; }
    if (!sec) continue;
    const room = line.match(/^-\s*Classroom:\s*(.+)$/i)?.[1];
    if (room) { sec.room = room.trim(); sec.roomAmbiguous = /\s\/\s/.test(room); continue; }
    if (!line.trim().startsWith("|")) { table = null; continue; }
    const cells = row(line);
    if (isRule(cells)) continue;
    if (/^day$/i.test(cells[0])) { table = "grid"; grids.set(sec, { header: cells, body: [] }); continue; }
    if (/^subject code$/i.test(cells[0])) { table = "subjects"; continue; }
    if (!table) { out.problems.push(`Section ${sec.name}: a table row is not under a timetable or subject table header: "${cut(line.trim(), 60)}"`); continue; }
    if (table === "grid") grids.get(sec)!.body.push(cells);
    if (table === "subjects") sec.subjects.push({ code: EMPTY.has(cells[0]) ? null : cells[0].toUpperCase(), name: cells[1], staff: cells[2] ?? "" });
  }
  for (const s of out.sections) {
    const g = grids.get(s);
    if (!g) out.problems.push(`Section ${s.name}: no timetable grid found.`);
    else buildEntries(s, g.header, g.body, out.problems);
  }
  return out;
}

// ---------- validation ----------

/** Errors stop a save; warnings are shown for the faculty to judge. `known` = subject codes that exist. */
export function checkEntries(entries: EntryInput[], known: Set<string>, section?: string): TimetableIssue[] {
  const issues: TimetableIssue[] = [];
  const err = (e: EntryInput, message: string) => issues.push({ severity: "error", ...where(section, e), message });
  for (const e of entries) {
    if (!Number.isInteger(e.day) || e.day < 1 || e.day > 7) err(e, "Day must be Monday to Sunday.");
    if (!TIME.test(e.start) || !TIME.test(e.end)) err(e, "Times must be HH:MM (24-hour).");
    else if (mins(e.start) >= mins(e.end)) err(e, "The end time must be after the start time.");
    if (!e.label.trim()) err(e, "Every period needs a label.");
    if (e.kind === "class" && e.options.length !== 1) err(e, "A class period needs exactly one subject.");
    if (e.kind === "lab_rotation" && e.options.length < 2) err(e, "A lab rotation needs at least two labs.");
    for (const o of e.options) if (!known.has(o.subjectCode)) err(e, `Subject code "${o.subjectCode || "(missing)"}" is not set up.`);
  }
  const byDay = Map.groupBy(entries.filter((e) => TIME.test(e.start) && TIME.test(e.end)), (e) => e.day);
  for (const list of byDay.values()) {
    const sorted = [...list].sort((a, b) => mins(a.start) - mins(b.start));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length && mins(sorted[j].start) < mins(sorted[i].end); j++) {
        const a = sorted[i], b = sorted[j];
        const same = a.start === b.start && a.end === b.end && a.label === b.label;
        err(b, same ? `"${b.label}" is listed twice.` : `"${b.label}" overlaps "${a.label}" (${a.start}–${a.end}).`);
      }
    }
  }
  return issues;
}

type Placed = { section: string; from: string | null; to: string | null; room: string | null; roomAmbiguous?: boolean; entries: EntryInput[] };
const datesOverlap = (a: Placed, b: Placed) => (!a.to || !b.from || a.to >= b.from) && (!b.to || !a.from || b.to >= a.from);

/** The same person, or the same classroom, in two sections at once. Shown as warnings: the printed source is authoritative. */
export function crossSectionConflicts(placed: Placed[]): TimetableIssue[] {
  const issues: TimetableIssue[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const A = placed[i], B = placed[j];
    if (A.section === B.section || !datesOverlap(A, B)) continue;
    for (const a of A.entries) for (const b of B.entries) {
      if (a.day !== b.day || !(mins(a.start) < mins(b.end) && mins(b.start) < mins(a.end))) continue;
      const people = staffNames(a).filter((p) => staffNames(b).includes(p));
      for (const p of people) {
        const k = `p|${p}|${a.day}|${[A.section, B.section].sort()}|${a.start}|${b.start}`;
        if (seen.has(k)) continue;
        seen.add(k);
        issues.push({ severity: "warning", ...where(A.section, a), message: `${p} is listed in Section ${A.section} (${a.label} ${a.start}–${a.end}) and Section ${B.section} (${b.label} ${b.start}–${b.end}) at the same time.` });
      }
      const roomA = a.room ?? (a.kind === "class" && !A.roomAmbiguous ? A.room : null);
      const roomB = b.room ?? (b.kind === "class" && !B.roomAmbiguous ? B.room : null);
      if (roomA && roomA === roomB) {
        issues.push({ severity: "warning", ...where(A.section, a), message: `Room ${roomA} is used by Section ${A.section} (${a.label}) and Section ${B.section} (${b.label}) at the same time.` });
      }
    }
  }
  return issues;
}

// ---------- import ----------

async function publishedFor(sectionIds: string[]) {
  if (!sectionIds.length) return [];
  const versions = await db.select().from(timetables).where(and(inArray(timetables.sectionId, sectionIds), eq(timetables.status, "published")));
  const entries = versions.length ? await db.select().from(timetableEntries).where(inArray(timetableEntries.timetableId, versions.map((v) => v.id))) : [];
  return versions.map((v) => ({ ...v, entries: entries.filter((e) => e.timetableId === v.id) }));
}

export async function previewTimetableImport(text: string) {
  const parsed = parseTimetableMarkdown(text);
  const issues: TimetableIssue[] = parsed.problems.map((message) => ({ severity: "error", message }));
  if (!parsed.sections.length) issues.push({ severity: "error", message: "No sections were found. Each section must start with a heading like \"# Section A — Semester III A\"." });
  if (!parsed.yearLabel) issues.push({ severity: "error", message: "The academic year is missing (\"- Academic year: 2026–2027\")." });
  if (!parsed.semester) issues.push({ severity: "error", message: "The semester is missing (\"- Semester: III\")." });
  if (!parsed.effectiveFrom) issues.push({ severity: "error", message: "The effective date is missing (\"- Effective from (W.E.F.): 07-09-2026\")." });
  const names = parsed.sections.map((s) => s.name);
  for (const n of new Set(names)) if (names.filter((x) => x === n).length > 1) issues.push({ severity: "error", message: `Section ${n} appears more than once.` });

  const year = parsed.yearLabel ? await db.query.academicYears.findFirst({ where: eq(academicYears.label, parsed.yearLabel) }) : undefined;
  const existing = year ? await db.select().from(sections).where(eq(sections.academicYearId, year.id)) : [];
  const codes = [...new Set(parsed.sections.flatMap((s) => s.subjects.map((x) => x.code).filter((c): c is string => !!c)))];
  const known = codes.length ? await db.select().from(subjects).where(inArray(subjects.code, codes)) : [];
  const createSubjects = codes.filter((c) => !known.some((k) => k.code === c))
    .map((code) => ({ code, name: parsed.sections.flatMap((s) => s.subjects).find((x) => x.code === code)!.name }));
  for (const k of known) {
    const printed = parsed.sections.flatMap((s) => s.subjects).find((x) => x.code === k.code)!.name;
    if (printed.toLowerCase() !== k.name.toLowerCase()) issues.push({ severity: "warning", message: `Subject ${k.code} is already set up as "${k.name}"; the timetable prints "${printed}". The existing name is kept.` });
  }
  const current = await publishedFor(existing.map((s) => s.id));
  for (const s of parsed.sections) {
    issues.push(...checkEntries(s.entries, new Set(s.subjects.map((x) => x.code).filter((c): c is string => !!c)), s.name));
    if (s.roomAmbiguous) issues.push({ severity: "warning", section: s.name, message: `Section ${s.name}'s classroom is printed as "${s.room}" (more than one room). Room clashes are not checked for this section.` });
    const ex = existing.find((x) => x.name === s.name);
    for (const v of current.filter((v) => v.sectionId === ex?.id)) {
      if (parsed.effectiveFrom && v.effectiveFrom && v.effectiveFrom >= parsed.effectiveFrom) {
        issues.push({ severity: "error", section: s.name, message: `Section ${s.name} already has a published timetable from ${v.effectiveFrom}. Publish a revision with a later date instead.` });
      } else if (!v.effectiveTo || (parsed.effectiveFrom && v.effectiveTo >= parsed.effectiveFrom)) {
        issues.push({ severity: "warning", section: s.name, message: `Section ${s.name}'s current timetable will end on ${parsed.effectiveFrom ? addDays(parsed.effectiveFrom, -1) : "the day before"}. Its history and attendance stay as they are.` });
      }
    }
  }
  issues.push(...crossSectionConflicts(parsed.sections.map((s) => ({ section: s.name, from: parsed.effectiveFrom, to: null, room: s.room, roomAmbiguous: s.roomAmbiguous, entries: s.entries }))));
  return {
    meta: { yearLabel: parsed.yearLabel, semester: parsed.semester, effectiveFrom: parsed.effectiveFrom, source: parsed.source },
    sections: parsed.sections.map((s) => ({ ...s, exists: existing.some((x) => x.name === s.name) })),
    create: {
      year: year ? null : parsed.yearLabel,
      sections: parsed.sections.filter((s) => !existing.some((x) => x.name === s.name)).map((s) => s.name),
      subjects: createSubjects,
    },
    review: parsed.sections.flatMap((s) => s.entries.filter((e) => e.needsReview).map((e) => ({ section: s.name, day: e.day, start: e.start, end: e.end, label: e.label, note: e.reviewNote }))),
    issues,
    canImport: !issues.some((i) => i.severity === "error"),
    hash: fingerprint(parsed),
  };
}

export async function importTimetable(actor: Actor, text: string, hash: string) {
  const p = await previewTimetableImport(text);
  if (!p.canImport) throw badRequest("The timetable has problems that must be fixed first. Nothing was imported.", p.issues);
  if (p.hash !== hash) throw conflict("stale", "The timetable text changed after the preview. Preview it again.");
  const from = p.meta.effectiveFrom!;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('timetable-import'))`);
    let year = await tx.query.academicYears.findFirst({ where: eq(academicYears.label, p.meta.yearLabel!) });
    if (!year) {
      const anyCurrent = await tx.query.academicYears.findFirst({ where: eq(academicYears.isCurrent, true) });
      [year] = await tx.insert(academicYears).values({ label: p.meta.yearLabel!, isCurrent: !anyCurrent }).returning();
      await audit(tx, actor, { action: "year.create", entityType: "academic_year", entityId: year.id, after: year });
    }
    for (const s of p.create.subjects) {
      const [row] = await tx.insert(subjects).values(s).onConflictDoNothing().returning();
      if (row) await audit(tx, actor, { action: "subject.create", entityType: "subject", entityId: row.id, after: row });
    }
    const subjectIds = new Map((await tx.select().from(subjects)).map((s) => [s.code, s.id]));
    const created: { section: string; timetableId: string; entries: number; review: number }[] = [];
    for (const s of p.sections) {
      let section = await tx.query.sections.findFirst({ where: and(eq(sections.academicYearId, year.id), eq(sections.name, s.name)) });
      if (!section) {
        [section] = await tx.insert(sections).values({ academicYearId: year.id, name: s.name }).returning();
        await audit(tx, actor, { action: "section.create", entityType: "section", entityId: section.id, after: section });
      }
      for (const code of new Set(s.subjects.map((x) => x.code).filter((c): c is string => !!c))) {
        await tx.insert(sectionSubjects).values({ sectionId: section.id, subjectId: subjectIds.get(code)! }).onConflictDoNothing();
      }
      const tt = await publish(tx, actor, {
        sectionId: section.id, semester: p.meta.semester!, room: s.room, effectiveFrom: from,
        sourceNote: [p.meta.source, s.roomAmbiguous ? "Classroom printed with more than one room." : null, ...s.notes].filter(Boolean).join(" "),
      }, s.entries);
      created.push({ section: s.name, timetableId: tt.id, entries: s.entries.length, review: s.entries.filter((e) => e.needsReview).length });
    }
    return { effectiveFrom: from, created };
  });
}

/** Inserts a published version and ends the one it replaces the day before. Entries of older versions are never changed. */
async function publish(tx: Tx, actor: Actor, v: { sectionId: string; semester: string; room: string | null; effectiveFrom: string; sourceNote?: string; basedOnId?: string }, entries: EntryInput[], draftId?: string) {
  const later = await tx.query.timetables.findFirst({
    where: and(eq(timetables.sectionId, v.sectionId), eq(timetables.status, "published"), gte(timetables.effectiveFrom, v.effectiveFrom)),
  });
  if (later) throw conflict("overlap", `This section already has a timetable published from ${later.effectiveFrom}. Choose a later effective date.`);
  const closed = await tx.update(timetables).set({ effectiveTo: addDays(v.effectiveFrom, -1) })
    .where(and(eq(timetables.sectionId, v.sectionId), eq(timetables.status, "published"), or(isNull(timetables.effectiveTo), gte(timetables.effectiveTo, v.effectiveFrom))))
    .returning({ id: timetables.id });
  let tt: typeof timetables.$inferSelect;
  if (draftId) {
    [tt] = await tx.update(timetables).set({ status: "published", effectiveFrom: v.effectiveFrom, effectiveTo: null, publishedAt: new Date() }).where(eq(timetables.id, draftId)).returning();
  } else {
    [tt] = await tx.insert(timetables).values({ ...v, status: "published", publishedAt: new Date() }).returning();
    if (entries.length) await tx.insert(timetableEntries).values(entries.map((e) => entryRow(tt.id, e)));
  }
  await audit(tx, actor, { action: "timetable.publish", entityType: "timetable", entityId: tt.id, after: { effectiveFrom: v.effectiveFrom, entries: entries.length, closed: closed.map((c) => c.id) } });
  return tt;
}

const entryRow = (timetableId: string, e: EntryInput) => ({
  timetableId, day: e.day, start: e.start, end: e.end, label: e.label.trim(), kind: e.kind, options: e.options,
  staff: e.staff?.trim() || null, room: e.room?.trim() || null, needsReview: !!e.needsReview, reviewNote: e.reviewNote ?? null,
});

// ---------- versions and editing ----------

export async function listTimetables() {
  const rows = await db.select({
    id: timetables.id, sectionId: timetables.sectionId, sectionName: sections.name, semester: timetables.semester, room: timetables.room,
    status: timetables.status, effectiveFrom: timetables.effectiveFrom, effectiveTo: timetables.effectiveTo, sourceNote: timetables.sourceNote,
    publishedAt: timetables.publishedAt, createdAt: timetables.createdAt,
    entries: sql<number>`(select count(*) from ${timetableEntries} where ${timetableEntries.timetableId} = ${timetables.id})`.mapWith(Number),
    review: sql<number>`(select count(*) from ${timetableEntries} where ${timetableEntries.timetableId} = ${timetables.id} and ${timetableEntries.needsReview})`.mapWith(Number),
  }).from(timetables).innerJoin(sections, eq(sections.id, timetables.sectionId))
    .orderBy(asc(sections.name), sql`${timetables.effectiveFrom} desc nulls first`);
  const t = today();
  return rows.map((r) => ({
    ...r,
    state: r.status === "draft" ? "draft" : r.effectiveFrom! > t ? "upcoming" : r.effectiveTo && r.effectiveTo < t ? "past" : "current",
  }));
}

const timetableCols = {
  id: timetables.id, sectionId: timetables.sectionId, semester: timetables.semester, room: timetables.room, status: timetables.status,
  effectiveFrom: timetables.effectiveFrom, effectiveTo: timetables.effectiveTo, sourceNote: timetables.sourceNote, basedOnId: timetables.basedOnId,
};

export async function timetableDetail(id: string) {
  const [tt] = await db.select({ ...timetableCols, sectionName: sections.name }).from(timetables).innerJoin(sections, eq(sections.id, timetables.sectionId)).where(eq(timetables.id, id));
  if (!tt) throw notFound("Timetable");
  const entries = await db.select().from(timetableEntries).where(eq(timetableEntries.timetableId, id)).orderBy(asc(timetableEntries.day), asc(timetableEntries.start));
  return { ...tt, entries };
}

async function draftOf(id: string) {
  const tt = await db.query.timetables.findFirst({ where: eq(timetables.id, id) });
  if (!tt) throw notFound("Timetable");
  if (tt.status !== "draft") throw conflict("published", "A published timetable cannot be edited. Create a revision instead.");
  return tt;
}

async function oneDraftPerSection(sectionId: string) {
  const d = await db.query.timetables.findFirst({ where: and(eq(timetables.sectionId, sectionId), eq(timetables.status, "draft")) });
  if (d) throw conflict("draft_exists", "This section already has a draft. Edit or discard it first.");
}

/** Copies a published version into a new draft. The original and its attendance links are untouched. */
export async function reviseTimetable(actor: Actor, id: string) {
  const src = await timetableDetail(id);
  await oneDraftPerSection(src.sectionId);
  return db.transaction(async (tx) => {
    const [tt] = await tx.insert(timetables).values({ sectionId: src.sectionId, semester: src.semester, room: src.room, sourceNote: src.sourceNote, basedOnId: src.id }).returning();
    if (src.entries.length) {
      await tx.insert(timetableEntries).values(src.entries.map((e) => ({ ...entryRow(tt.id, { ...e, kind: e.kind as Kind }), verifiedAt: e.verifiedAt })));
    }
    await audit(tx, actor, { action: "timetable.revise", entityType: "timetable", entityId: tt.id, after: { basedOn: src.id } });
    return tt;
  });
}

export async function createDraft(actor: Actor, sectionId: string, semester: string, room?: string | null) {
  semester = semester.trim();
  if (!semester || semester.length > 20) throw badRequest("Enter the semester, for example III.");
  if (!(await db.query.sections.findFirst({ where: eq(sections.id, sectionId) }))) throw notFound("Section");
  await oneDraftPerSection(sectionId);
  const [tt] = await db.insert(timetables).values({ sectionId, semester, room: room?.trim() || null }).returning();
  await audit(db, actor, { action: "timetable.create", entityType: "timetable", entityId: tt.id, after: tt });
  return tt;
}

async function knownCodes(sectionId: string) {
  const rows = await db.select({ code: subjects.code }).from(sectionSubjects).innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId)).where(eq(sectionSubjects.sectionId, sectionId));
  return new Set(rows.map((r) => r.code));
}

/** Replaces a draft's entries. Errors (bad times, overlaps, unknown subjects) reject the whole save. */
export async function saveDraftEntries(actor: Actor, id: string, entries: EntryInput[], meta: { room?: string | null; semester?: string }) {
  const tt = await draftOf(id);
  const section = (await db.query.sections.findFirst({ where: eq(sections.id, tt.sectionId) }))!;
  const issues = checkEntries(entries, await knownCodes(tt.sectionId), section.name);
  if (issues.some((i) => i.severity === "error")) throw badRequest("The timetable has problems. Nothing was saved.", issues);
  await db.transaction(async (tx) => {
    await tx.delete(timetableEntries).where(eq(timetableEntries.timetableId, id));
    if (entries.length) await tx.insert(timetableEntries).values(entries.map((e) => entryRow(id, e)));
    await tx.update(timetables).set({ room: meta.room === undefined ? tt.room : meta.room?.trim() || null, semester: meta.semester?.trim() || tt.semester }).where(eq(timetables.id, id));
    await audit(tx, actor, { action: "timetable.edit", entityType: "timetable", entityId: id, after: { entries: entries.length } });
  });
  return { ...(await timetableDetail(id)), issues };
}

export async function publishDraft(actor: Actor, id: string, effectiveFrom: string) {
  if (!isDate(effectiveFrom)) throw badRequest("Choose the date this timetable takes effect.");
  const tt = await draftOf(id);
  const detail = await timetableDetail(id);
  if (!detail.entries.length) throw badRequest("Add at least one period before publishing.");
  const entries = detail.entries.map((e) => ({ ...e, kind: e.kind as Kind }));
  const issues = checkEntries(entries, await knownCodes(tt.sectionId), detail.sectionName);
  if (issues.some((i) => i.severity === "error")) throw badRequest("The timetable has problems. It was not published.", issues);
  return db.transaction((tx) => publish(tx, actor, { sectionId: tt.sectionId, semester: tt.semester, room: tt.room, effectiveFrom }, entries, id));
}

export async function discardDraft(actor: Actor, id: string) {
  await draftOf(id);
  await db.delete(timetables).where(eq(timetables.id, id));
  await audit(db, actor, { action: "timetable.discard", entityType: "timetable", entityId: id });
  return { ok: true };
}

/** Marks a flagged period as checked against the printed source. Allowed on published versions: it changes no schedule. */
export async function verifyEntry(actor: Actor, entryId: string) {
  const [row] = await db.update(timetableEntries).set({ needsReview: false, verifiedAt: new Date() }).where(eq(timetableEntries.id, entryId)).returning();
  if (!row) throw notFound("Timetable period");
  await audit(db, actor, { action: "timetable.verify", entityType: "timetable_entry", entityId: entryId, before: { reviewNote: row.reviewNote } });
  return row;
}

// ---------- schedule reading (shared by the website and WhatsApp) ----------

/** Published versions in effect on a date, with their entries. */
async function inEffect(date: string, sectionId?: string) {
  const versions = await db.select({ ...timetableCols, sectionName: sections.name }).from(timetables)
    .innerJoin(sections, eq(sections.id, timetables.sectionId))
    .where(and(eq(timetables.status, "published"), lte(timetables.effectiveFrom, date), or(isNull(timetables.effectiveTo), gte(timetables.effectiveTo, date)),
      sectionId ? eq(timetables.sectionId, sectionId) : undefined))
    .orderBy(asc(sections.name));
  const entries = versions.length
    ? await db.select().from(timetableEntries).where(inArray(timetableEntries.timetableId, versions.map((v) => v.id))).orderBy(asc(timetableEntries.day), asc(timetableEntries.start))
    : [];
  return { versions, entries };
}

async function subjectNames() {
  return new Map((await db.select({ code: subjects.code, name: subjects.name }).from(subjects)).map((s) => [s.code, s.name]));
}

export async function weekTimetable(f: { date?: string; sectionId?: string; subjectCode?: string; staff?: string }) {
  const date = f.date && isDate(f.date) ? f.date : today();
  const { versions, entries } = await inEffect(date, f.sectionId);
  const names = await subjectNames();
  const versionOf = new Map(versions.map((v) => [v.id, v]));
  const all = entries.map((e) => ({
    ...e, sectionId: versionOf.get(e.timetableId)!.sectionId, sectionName: versionOf.get(e.timetableId)!.sectionName,
    room: e.room ?? (e.kind === "class" ? versionOf.get(e.timetableId)!.room : null),
    staffNames: staffNames(e), options: e.options.map((o) => ({ ...o, subjectName: names.get(o.subjectCode) ?? o.subjectCode })),
  }));
  const shown = all.filter((e) => (!f.subjectCode || e.options.some((o) => o.subjectCode === f.subjectCode)) && (!f.staff || e.staffNames.includes(f.staff)));
  return {
    date, versions,
    entries: shown,
    staff: [...new Set(all.flatMap((e) => e.staffNames))].sort(),
    subjects: [...new Map(all.flatMap((e) => e.options.map((o) => [o.subjectCode, o.subjectName] as const))).entries()].sort().map(([code, name]) => ({ code, name })),
  };
}

export type DaySchedule = Awaited<ReturnType<typeof daySchedule>>;
export type Occurrence = DaySchedule["periods"][number];

/**
 * Everything scheduled on a date, with what actually happened: each subject option stays "scheduled" until the faculty
 * records it as conducted, cancelled or rescheduled. Holidays are shown, never inferred.
 */
export async function daySchedule(date: string, sectionId?: string) {
  if (!isDate(date)) throw badRequest("Enter a valid date.");
  const { versions, entries } = await inEffect(date, sectionId);
  const todays = entries.filter((e) => e.day === weekday(date));
  const sectionIds = versions.map((v) => v.sectionId);
  const links = sectionIds.length
    ? await db.select({ id: sectionSubjects.id, sectionId: sectionSubjects.sectionId, code: subjects.code, name: subjects.name })
      .from(sectionSubjects).innerJoin(subjects, eq(subjects.id, sectionSubjects.subjectId)).where(inArray(sectionSubjects.sectionId, sectionIds))
    : [];
  const sessions = links.length
    ? await db.select().from(classSessions).where(and(eq(classSessions.date, date), inArray(classSessions.sectionSubjectId, links.map((l) => l.id))))
    : [];
  const off = await db.select().from(holidays)
    .where(and(eq(holidays.date, date), sectionIds.length ? or(isNull(holidays.sectionId), inArray(holidays.sectionId, sectionIds)) : isNull(holidays.sectionId)));
  const versionOf = new Map(versions.map((v) => [v.id, v]));
  const past = date <= today();
  const periods = todays.map((e) => {
    const v = versionOf.get(e.timetableId)!;
    const holiday = off.find((h) => !h.sectionId || h.sectionId === v.sectionId) ?? null;
    const slot = periodSlot(e);
    return {
      entryId: e.id, sectionId: v.sectionId, sectionName: v.sectionName, timetableId: v.id, day: e.day, start: e.start, end: e.end, slot,
      label: e.label, kind: e.kind, staff: e.staff, room: e.room ?? (e.kind === "class" ? v.room : null),
      needsReview: e.needsReview, reviewNote: e.reviewNote, holiday: holiday?.label ?? null,
      options: e.options.map((o) => {
        const link = links.find((l) => l.sectionId === v.sectionId && l.code === o.subjectCode);
        const s = link && sessions.find((x) => x.sectionSubjectId === link.id && (x.timetableEntryId === e.id || x.slot === slot));
        const state: string = s ? s.status : holiday ? "holiday" : past ? "scheduled" : "upcoming";
        return { ...o, subjectName: link?.name ?? o.subjectCode, sectionSubjectId: link?.id ?? null, sessionId: s?.id ?? null, state, rescheduledTo: s?.rescheduledTo ?? null };
      }),
    };
  }).sort((a, b) => a.start.localeCompare(b.start) || a.sectionName.localeCompare(b.sectionName));
  return { date, weekday: weekday(date), holidays: off, periods, hasTimetable: versions.length > 0 };
}

/** Validates that a timetable period can be used for a class record on this date. Returns its slot label. */
export async function periodFor(entryId: string, info: { sectionId: string; subjectCode: string }, date: string) {
  const [row] = await db.select({ entry: timetableEntries, tt: timetables }).from(timetableEntries)
    .innerJoin(timetables, eq(timetables.id, timetableEntries.timetableId)).where(eq(timetableEntries.id, entryId));
  if (!row) throw badRequest("That timetable period was not found.");
  const { entry, tt } = row;
  if (tt.sectionId !== info.sectionId) throw badRequest("That timetable period belongs to another section.");
  if (tt.status !== "published" || !tt.effectiveFrom || tt.effectiveFrom > date || (tt.effectiveTo && tt.effectiveTo < date)) {
    throw badRequest("That timetable period is not in effect on the chosen date.");
  }
  if (entry.day !== weekday(date)) throw badRequest(`That period is on ${DAYS[entry.day - 1]}, not on the chosen date.`);
  if (!entry.options.some((o) => o.subjectCode === info.subjectCode)) throw badRequest(`${info.subjectCode} is not scheduled in that period.`);
  return { slot: periodSlot(entry), entry };
}

export async function holidayOn(date: string, sectionId: string) {
  return db.query.holidays.findFirst({ where: and(eq(holidays.date, date), or(isNull(holidays.sectionId), eq(holidays.sectionId, sectionId))) });
}

// ---------- holidays ----------

export async function listHolidays(from?: string) {
  return db.select({ id: holidays.id, date: holidays.date, label: holidays.label, sectionId: holidays.sectionId, sectionName: sections.name })
    .from(holidays).leftJoin(sections, eq(sections.id, holidays.sectionId))
    .where(from ? gte(holidays.date, from) : undefined).orderBy(asc(holidays.date));
}

export async function addHoliday(actor: Actor, h: { date: string; sectionId?: string | null; label: string }) {
  const label = h.label.replace(/\s+/g, " ").trim();
  if (!isDate(h.date)) throw badRequest("Enter a valid date.");
  if (!label || label.length > 80) throw badRequest("Enter a short reason, for example Gandhi Jayanti.");
  const [row] = await db.insert(holidays).values({ date: h.date, sectionId: h.sectionId ?? null, label }).onConflictDoNothing().returning();
  if (!row) throw conflict("duplicate", "That date is already marked as a holiday.");
  await audit(db, actor, { action: "holiday.add", entityType: "holiday", entityId: row.id, after: row });
  return row;
}

export async function removeHoliday(actor: Actor, id: string) {
  const [row] = await db.delete(holidays).where(eq(holidays.id, id)).returning();
  if (!row) throw notFound("Holiday");
  await audit(db, actor, { action: "holiday.remove", entityType: "holiday", entityId: id, before: row });
  return { ok: true };
}
