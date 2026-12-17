import { parse } from 'csv-parse/sync';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { auth } from '../auth/auth.js';
import type { TransactionClient } from '../generated/prisma/internal/prismaNamespace.js';
import { prisma } from '../prisma/client.js';

/**
 * Operator import of academic structure (decision D3): one CSV per entity, processed in FILE_ORDER.
 * Everything runs in one transaction; a dry run, or any row error, rolls the whole import back.
 * Section references use "DEPT-SEMESTER-SECTION" (e.g. AIML-3-A); a section's own teaching group is named "AIML 3A".
 */
export const FILE_ORDER = ['terms', 'departments', 'subjects', 'syllabus', 'faculty', 'students', 'groups', 'allocations', 'timetable', 'holidays'] as const;
export type ImportFileName = (typeof FILE_ORDER)[number];
export type ImportFiles = Partial<Record<ImportFileName, Record<string, string>[]>>;

export interface ImportReport {
  committed: boolean;
  counts: Partial<Record<ImportFileName, { created: number; updated: number }>>;
  errors: { file: ImportFileName; row: number; message: string }[];
  invitedFaculty: string[]; // new accounts; set-password emails go out only after commit
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').transform((d) => new Date(`${d}T00:00:00Z`));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM (24h)');
const code = z.string().min(1).transform((s) => s.toUpperCase());
const sectionRef = z.string().regex(/^[A-Za-z0-9]+-\d{1,2}-[A-Za-z0-9]+$/, 'use DEPT-SEMESTER-SECTION, e.g. AIML-3-A');
// shortcut: generic USN shape only; add per-institution USN patterns (DATABASE_MODEL §4) when a second institution onboards.
const usn = z.string().transform((s) => s.trim().toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{6,20}$/, 'invalid USN'));
const DAYS: Record<string, number> = { MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 7 };
const day = z.string().transform((s) => DAYS[s.trim().slice(0, 3).toUpperCase()] ?? Number(s)).pipe(z.number().int().min(1).max(7));

const rowSchemas = {
  terms: z.object({ academic_year: z.string().regex(/^\d{4}-\d{2}$/, 'use e.g. 2026-27'), name: z.string().min(1), start_date: date, end_date: date, is_current: z.enum(['yes', 'no']).optional() }),
  departments: z.object({ code, name: z.string().min(1) }),
  subjects: z.object({ code, name: z.string().min(1), department: code, kind: z.enum(['THEORY', 'LAB']).optional(), credits: z.coerce.number().int().min(0).max(30).optional() }),
  syllabus: z.object({ subject: code, unit: z.coerce.number().int().min(1).max(50), unit_title: z.string().min(1), topic: z.string().trim().min(1), hours: z.coerce.number().positive().max(99) }),
  faculty: z.object({ email: z.string().email().transform((s) => s.toLowerCase()), name: z.string().min(1), employee_code: z.string().optional(), department: code, designation: z.string().optional(),
    // WhatsApp number with country code; spaces, dashes and + are dropped.
    phone: z.string().optional().transform((s) => (s ? s.replace(/[\s()+-]/g, '') : undefined)).pipe(z.string().regex(/^\d{10,15}$/, 'phone must be 10 to 15 digits with the country code').optional()) }),
  students: z.object({ usn, name: z.string().min(1), email: z.string().email().optional(), term: z.string().min(1), section: sectionRef }),
  groups: z.object({ term: z.string().min(1), kind: z.enum(['BATCH', 'ELECTIVE']), name: z.string().min(1), section: sectionRef.optional(), usn }),
  allocations: z.object({ term: z.string().min(1), subject: code, faculty_email: z.string().email().transform((s) => s.toLowerCase()), group: z.string().min(1) }),
  timetable: z.object({ term: z.string().min(1), subject: code, faculty_email: z.string().email().transform((s) => s.toLowerCase()), group: z.string().min(1), day, start: time, end: time, room: z.string().optional() }),
  holidays: z.object({ date, name: z.string().min(1) }),
} satisfies Record<ImportFileName, z.ZodType>;

class RowError extends Error {}
class Rollback extends Error {}

export async function importAcademicData(institutionCode: string, files: ImportFiles, opts: { commit: boolean }): Promise<ImportReport> {
  const report: ImportReport = { committed: false, counts: {}, errors: [], invitedFaculty: [] };
  const institution = await prisma.institution.findUnique({ where: { code: institutionCode } });
  if (!institution) throw new Error(`No institution with code ${institutionCode}`);
  const inst = institution.id;
  const ctx = await auth.$context;

  try {
    await prisma.$transaction(
      async (tx) => {
        const h = handlers(tx, inst, report, (p) => ctx.password.hash(p));
        for (const file of FILE_ORDER) {
          const rows = files[file];
          if (!rows) continue;
          report.counts[file] = { created: 0, updated: 0 };
          for (const [i, raw] of rows.entries()) {
            const parsed = rowSchemas[file].safeParse(blankToUndefined(raw));
            if (!parsed.success) {
              report.errors.push({ file, row: i + 2, message: parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
              continue;
            }
            try {
              const created = await (h[file] as (r: unknown) => Promise<boolean>)(parsed.data);
              report.counts[file]![created ? 'created' : 'updated']++;
            } catch (e) {
              if (!(e instanceof RowError)) throw e;
              report.errors.push({ file, row: i + 2, message: e.message });
            }
          }
        }
        if (report.errors.length || !opts.commit) throw new Rollback();
      },
      { timeout: 300_000, maxWait: 10_000 },
    );
    report.committed = true;
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }

  if (report.committed) {
    for (const email of report.invitedFaculty) await auth.api.requestPasswordReset({ body: { email } });
  }
  return report;
}

/** Reads <folder>/<name>.csv for each name in FILE_ORDER; missing files are skipped. */
export function readCsvFolder(folder: string): ImportFiles {
  const files: ImportFiles = {};
  for (const name of FILE_ORDER) {
    const path = join(folder, `${name}.csv`);
    if (existsSync(path)) files[name] = parse(readFileSync(path), { columns: true, skip_empty_lines: true, trim: true, bom: true });
  }
  return files;
}

function blankToUndefined(row: Record<string, string>) {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v?.trim() ? v.trim() : undefined]));
}

type Rows = { [K in ImportFileName]: z.output<(typeof rowSchemas)[K]> };

function handlers(tx: TransactionClient, inst: string, report: ImportReport, hash: (p: string) => Promise<string>) {
  const term = async (name: string) =>
    (await tx.academicTerm.findUnique({ where: { institutionId_name: { institutionId: inst, name } } })) ?? fail(`unknown term "${name}"`);
  const dept = async (c: string) =>
    (await tx.department.findUnique({ where: { institutionId_code: { institutionId: inst, code: c } } })) ?? fail(`unknown department "${c}"`);
  const student = async (u: string) => (await tx.student.findUnique({ where: { institutionId_usn: { institutionId: inst, usn: u } } })) ?? fail(`unknown student ${u}`);
  const faculty = async (email: string) =>
    (await tx.facultyProfile.findFirst({ where: { institutionId: inst, user: { email } } })) ?? fail(`unknown faculty ${email}`);
  const group = async (termId: string, name: string) =>
    (await tx.teachingGroup.findUnique({ where: { termId_name: { termId, name } } })) ?? fail(`unknown teaching group "${name}"`);
  const subject = async (c: string) =>
    (await tx.subject.findUnique({ where: { institutionId_code: { institutionId: inst, code: c } } })) ?? fail(`unknown subject ${c}`);

  // Topic order = row order within a unit in this import.
  const topicPosition = new Map<string, number>();

  /** Finds or creates a section and its SECTION teaching group. */
  const section = async (termId: string, ref: string) => {
    const [d, sem, sec] = ref.split('-');
    const department = await dept(d.toUpperCase());
    const key = { termId, departmentId: department.id, semesterNumber: Number(sem), name: sec.toUpperCase() };
    const s =
      (await tx.section.findUnique({ where: { termId_departmentId_semesterNumber_name: key } })) ??
      (await tx.section.create({ data: { ...key, institutionId: inst } }));
    const groupName = `${department.code} ${s.semesterNumber}${s.name}`;
    await tx.teachingGroup.upsert({
      where: { termId_name: { termId, name: groupName } },
      update: {},
      create: { institutionId: inst, termId, kind: 'SECTION', sectionId: s.id, name: groupName },
    });
    return s;
  };

  const allocation = async (r: { term: string; subject: string; faculty_email: string; group: string }) => {
    const t = await term(r.term);
    const key = { subjectId: (await subject(r.subject)).id, facultyProfileId: (await faculty(r.faculty_email)).id, teachingGroupId: (await group(t.id, r.group)).id };
    return { termId: t.id, key, existing: await tx.subjectAllocation.findUnique({ where: { subjectId_facultyProfileId_teachingGroupId: key } }) };
  };

  return {
    async terms(r: Rows['terms']) {
      if (r.end_date <= r.start_date) fail('end_date must be after start_date');
      const where = { institutionId_name: { institutionId: inst, name: r.name } };
      const existing = await tx.academicTerm.findUnique({ where });
      const isCurrent = r.is_current === 'yes';
      if (isCurrent) await tx.academicTerm.updateMany({ where: { institutionId: inst, isCurrent: true }, data: { isCurrent: false } });
      const data = { academicYear: r.academic_year, startDate: r.start_date, endDate: r.end_date, isCurrent };
      await tx.academicTerm.upsert({ where, update: data, create: { ...data, institutionId: inst, name: r.name } });
      return !existing;
    },
    async departments(r: Rows['departments']) {
      const where = { institutionId_code: { institutionId: inst, code: r.code } };
      const existing = await tx.department.findUnique({ where });
      await tx.department.upsert({ where, update: { name: r.name }, create: { institutionId: inst, code: r.code, name: r.name } });
      return !existing;
    },
    async subjects(r: Rows['subjects']) {
      const where = { institutionId_code: { institutionId: inst, code: r.code } };
      const existing = await tx.subject.findUnique({ where });
      const data = { name: r.name, departmentId: (await dept(r.department)).id, kind: r.kind ?? 'THEORY', credits: r.credits };
      await tx.subject.upsert({ where, update: data, create: { ...data, institutionId: inst, code: r.code } });
      return !existing;
    },
    async faculty(r: Rows['faculty']) {
      const departmentId = (await dept(r.department)).id;
      const profile = { departmentId, employeeCode: r.employee_code, designation: r.designation, phone: r.phone };
      const user = await tx.user.findUnique({ where: { email: r.email } });
      if (r.phone) {
        const holder = await tx.facultyProfile.findUnique({ where: { phone: r.phone }, select: { userId: true } });
        if (holder && holder.userId !== user?.id) fail(`phone ${r.phone} is already linked to another faculty account`);
      }
      if (user) {
        if (user.institutionId !== inst) fail(`${r.email} belongs to another institution`);
        if (user.role !== 'FACULTY') fail(`${r.email} is not a faculty account`);
        await tx.user.update({ where: { id: user.id }, data: { name: r.name } });
        await tx.facultyProfile.upsert({ where: { userId: user.id }, update: profile, create: { ...profile, institutionId: inst, userId: user.id } });
        return false;
      }
      const id = crypto.randomUUID();
      await tx.user.create({
        data: {
          id, name: r.name, email: r.email, emailVerified: true, institutionId: inst, role: 'FACULTY',
          // unusable random password until the faculty member sets their own from the emailed link
          accounts: { create: { accountId: id, providerId: 'credential', password: await hash(randomBytes(24).toString('hex')) } },
          facultyProfile: { create: { ...profile, institutionId: inst } },
        },
      });
      report.invitedFaculty.push(r.email);
      return true;
    },
    async students(r: Rows['students']) {
      const t = await term(r.term);
      const s = await section(t.id, r.section);
      const where = { institutionId_usn: { institutionId: inst, usn: r.usn } };
      const existing = await tx.student.findUnique({ where });
      const data = { name: r.name, email: r.email ?? null, usnSuffix: r.usn.slice(-3) };
      const st = await tx.student.upsert({ where, update: data, create: { ...data, institutionId: inst, usn: r.usn } });
      await tx.studentEnrollment.upsert({
        where: { studentId_termId: { studentId: st.id, termId: t.id } },
        update: { sectionId: s.id, status: 'ACTIVE' },
        create: { studentId: st.id, termId: t.id, sectionId: s.id },
      });
      return !existing;
    },
    async groups(r: Rows['groups']) {
      const t = await term(r.term);
      if (r.kind === 'BATCH' && !r.section) fail('a BATCH needs its section');
      const sectionId = r.kind === 'BATCH' ? (await section(t.id, r.section!)).id : null;
      const st = await student(r.usn);
      const enrollment = await tx.studentEnrollment.findUnique({ where: { studentId_termId: { studentId: st.id, termId: t.id } } });
      if (!enrollment) fail(`${r.usn} is not enrolled in ${r.term}`);
      if (sectionId && enrollment.sectionId !== sectionId) fail(`${r.usn} is not in section ${r.section}`);
      const existing = await tx.teachingGroup.findUnique({ where: { termId_name: { termId: t.id, name: r.name } } });
      if (existing && (existing.kind !== r.kind || existing.sectionId !== sectionId)) fail(`group "${r.name}" already exists with a different kind or section`);
      const g = existing ?? (await tx.teachingGroup.create({ data: { institutionId: inst, termId: t.id, kind: r.kind, sectionId, name: r.name } }));
      const member = { groupId: g.id, studentId: st.id };
      const had = await tx.teachingGroupMember.findUnique({ where: { groupId_studentId: member } });
      if (!had) await tx.teachingGroupMember.create({ data: member });
      return !had;
    },
    async allocations(r: Rows['allocations']) {
      const { termId, key, existing } = await allocation(r);
      if (existing) {
        if (!existing.active) await tx.subjectAllocation.update({ where: { id: existing.id }, data: { active: true } });
        return false;
      }
      await tx.subjectAllocation.create({ data: { ...key, termId, institutionId: inst } });
      return true;
    },
    async timetable(r: Rows['timetable']) {
      if (r.end <= r.start) fail('end must be after start');
      const { existing } = await allocation(r);
      if (!existing) fail('no matching allocation; add it to allocations.csv first');
      const where = { allocationId_dayOfWeek_startTime: { allocationId: existing.id, dayOfWeek: r.day, startTime: r.start } };
      const had = await tx.timetableEntry.findUnique({ where });
      await tx.timetableEntry.upsert({ where, update: { endTime: r.end, room: r.room }, create: { allocationId: existing.id, dayOfWeek: r.day, startTime: r.start, endTime: r.end, room: r.room } });
      return !had;
    },
    // Topics are matched by unit + title, so re-importing keeps the links to class sessions.
    // shortcut: rows removed from the CSV are not deleted; add syllabus versioning when a revised syllabus must replace one in use.
    async syllabus(r: Rows['syllabus']) {
      const sub = await subject(r.subject);
      const syl = await tx.syllabus.upsert({ where: { subjectId: sub.id }, update: {}, create: { institutionId: inst, subjectId: sub.id } });
      const unit = await tx.syllabusUnit.upsert({
        where: { syllabusId_number: { syllabusId: syl.id, number: r.unit } },
        update: { title: r.unit_title },
        create: { syllabusId: syl.id, number: r.unit, title: r.unit_title },
      });
      const position = (topicPosition.get(unit.id) ?? 0) + 1;
      topicPosition.set(unit.id, position);
      const where = { unitId_title: { unitId: unit.id, title: r.topic } };
      const had = await tx.syllabusTopic.findUnique({ where });
      await tx.syllabusTopic.upsert({ where, update: { position, hours: r.hours }, create: { unitId: unit.id, title: r.topic, position, hours: r.hours } });
      return !had;
    },
    async holidays(r: Rows['holidays']) {
      const where = { institutionId_date: { institutionId: inst, date: r.date } };
      const had = await tx.holiday.findUnique({ where });
      await tx.holiday.upsert({ where, update: { name: r.name }, create: { institutionId: inst, date: r.date, name: r.name } });
      return !had;
    },
  };
}

function fail(message: string): never {
  throw new RowError(message);
}
