import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import { z } from 'zod';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { FacultyModule, FacultyService } from '../faculty/faculty.module.js';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../prisma/client.js';
import { expectedSessions, isoDate, localDate } from './schedule.js';

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM (24h)');
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);

const rangeSchema = z
  .object({ from: ymd, to: ymd })
  .refine((r) => r.from <= r.to, 'from must not be after to')
  .refine((r) => (asDate(r.to).getTime() - asDate(r.from).getTime()) / 864e5 <= 62, 'range is limited to 62 days');
const createSessionSchema = z.object({ allocationId: z.string().uuid(), date: ymd, startTime: hhmm, endTime: hhmm.optional() }).strict();
const statusSchema = z.object({ status: z.enum(['SCHEDULED', 'CANCELLED']) }).strict();
const studentQuerySchema = z.object({ q: z.string().trim().max(60).optional() });

export type Ctx = { facultyId: string; institutionId: string; timezone: string };
type GroupRef = { id: string; kind: 'SECTION' | 'BATCH' | 'ELECTIVE'; sectionId: string | null };

/** Students actively enrolled in the term who belong to any of the given teaching groups (decision D4). */
function rosterWhere(institutionId: string, termId: string, groups: GroupRef[]): Prisma.StudentWhereInput {
  const activeInTerm = { termId, status: 'ACTIVE' as const };
  const sectionIds = groups.filter((g) => g.kind === 'SECTION' && g.sectionId).map((g) => g.sectionId!);
  const memberGroupIds = groups.filter((g) => g.kind !== 'SECTION').map((g) => g.id);
  return {
    institutionId,
    active: true,
    OR: [
      { enrollments: { some: { ...activeInTerm, sectionId: { in: sectionIds } } } },
      { groupMembers: { some: { groupId: { in: memberGroupIds } } }, enrollments: { some: activeInTerm } },
    ],
  };
}

const allocationInclude = {
  subject: { select: { id: true, code: true, name: true, kind: true } },
  teachingGroup: { select: { id: true, name: true, kind: true, sectionId: true, section: { select: { semesterNumber: true, name: true, department: { select: { code: true } } } } } },
  timetable: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
} satisfies Prisma.SubjectAllocationInclude;

@Injectable()
export class AcademicService {
  constructor(private readonly faculty: FacultyService) {}

  async ctx(session: AuthSession): Promise<Ctx> {
    const p = await this.faculty.me(session);
    return { facultyId: p.id, institutionId: p.user.institution.id, timezone: p.user.institution.timezone };
  }

  private async currentTerm(institutionId: string) {
    const term = await prisma.academicTerm.findFirst({ where: { institutionId, isCurrent: true } });
    if (!term) throw new NotFoundException('No current academic term is set for your institution.');
    return term;
  }

  private myAllocations(c: Ctx, termId: string) {
    return prisma.subjectAllocation.findMany({
      where: { institutionId: c.institutionId, facultyProfileId: c.facultyId, termId, active: true },
      include: allocationInclude,
      orderBy: [{ subject: { code: 'asc' } }, { teachingGroup: { name: 'asc' } }],
    });
  }

  /** A class session of the caller's own allocation, or 404 (never reveal other faculty's sessions). */
  async mySession(c: Ctx, id: string) {
    const s = await prisma.classSession.findFirst({
      where: { id, institutionId: c.institutionId, allocation: { facultyProfileId: c.facultyId } },
      include: { allocation: { include: allocationInclude } },
    });
    if (!s) throw new NotFoundException('Class session not found.');
    return s;
  }

  async context(session: AuthSession) {
    const c = await this.ctx(session);
    const term = await this.currentTerm(c.institutionId);
    const allocations = await this.myAllocations(c, term.id);
    return {
      term: { id: term.id, name: term.name, academicYear: term.academicYear, startDate: isoDate(term.startDate), endDate: isoDate(term.endDate) },
      allocations: allocations.map((a) => ({
        id: a.id,
        subject: a.subject,
        group: { id: a.teachingGroup.id, name: a.teachingGroup.name, kind: a.teachingGroup.kind, section: a.teachingGroup.section },
        timetable: a.timetable.map((t) => ({ dayOfWeek: t.dayOfWeek, startTime: t.startTime, endTime: t.endTime, room: t.room })),
      })),
    };
  }

  async timetable(session: AuthSession, range: { from: string; to: string }) {
    return this.timetableFor(await this.ctx(session), range);
  }

  /** Expected plus stored sessions for one faculty member; also used by the reminder service, which has no user session. */
  async timetableFor(c: Ctx, range: { from: string; to: string }) {
    const term = await this.currentTerm(c.institutionId);
    const allocations = await this.myAllocations(c, term.id);
    const byId = new Map(allocations.map((a) => [a.id, a]));
    const [holidays, stored] = await Promise.all([
      prisma.holiday.findMany({ where: { institutionId: c.institutionId, date: { gte: asDate(range.from), lte: asDate(range.to) } } }),
      prisma.classSession.findMany({ where: { institutionId: c.institutionId, allocationId: { in: [...byId.keys()] }, date: { gte: asDate(range.from), lte: asDate(range.to) } }, include: { _count: { select: { records: true } } } }),
    ]);
    const slots = allocations.flatMap((a) => a.timetable.map((t) => ({ allocationId: a.id, timetableEntryId: t.id, dayOfWeek: t.dayOfWeek, startTime: t.startTime, endTime: t.endTime })));
    const expected = expectedSessions(slots, range, { start: isoDate(term.startDate), end: isoDate(term.endDate) }, new Set(holidays.map((h) => isoDate(h.date))));

    const key = (allocationId: string, date: string, start: string) => `${allocationId}|${date}|${start}`;
    const storedByKey = new Map(stored.map((s) => [key(s.allocationId, isoDate(s.date), s.startTime), s]));
    const rooms = new Map(allocations.flatMap((a) => a.timetable.map((t) => [t.id, t.room])));
    const item = (allocationId: string, date: string, startTime: string, endTime: string, room: string | null, s?: (typeof stored)[number]) => {
      const a = byId.get(allocationId)!;
      return {
        date, startTime, endTime, room,
        allocationId, subject: a.subject, group: { id: a.teachingGroup.id, name: a.teachingGroup.name, kind: a.teachingGroup.kind },
        sessionId: s?.id ?? null, kind: s?.kind ?? 'SCHEDULED', status: s?.status ?? 'SCHEDULED',
        attendanceTaken: (s?._count.records ?? 0) > 0,
      };
    };
    const items = expected.map((e) => {
      const s = storedByKey.get(key(e.allocationId, e.date, e.startTime));
      storedByKey.delete(key(e.allocationId, e.date, e.startTime));
      return item(e.allocationId, e.date, e.startTime, e.endTime, rooms.get(e.timetableEntryId) ?? null, s);
    });
    // Remaining stored rows are extra sessions (or sessions whose slot was later removed from the timetable).
    for (const s of storedByKey.values()) items.push(item(s.allocationId, isoDate(s.date), s.startTime, s.endTime, null, s));
    return items.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  }

  async today(session: AuthSession) {
    const c = await this.ctx(session);
    const today = localDate(c.timezone);
    return { date: today, classes: await this.timetable(session, { from: today, to: today }) };
  }

  /** Opens (lazily creates) a class session. Idempotent: the same slot returns the same session. */
  async createSession(session: AuthSession, body: z.infer<typeof createSessionSchema>) {
    const c = await this.ctx(session);
    const allocation = await prisma.subjectAllocation.findFirst({
      where: { id: body.allocationId, institutionId: c.institutionId, facultyProfileId: c.facultyId, active: true },
      include: { term: true, timetable: true },
    });
    if (!allocation) throw new NotFoundException('Allocation not found.');
    if (body.date < isoDate(allocation.term.startDate) || body.date > isoDate(allocation.term.endDate)) throw new BadRequestException('The date is outside the academic term.');
    if (body.date > localDate(c.timezone)) throw new BadRequestException('Sessions can only be opened on or before today.');

    const date = asDate(body.date);
    const holiday = await prisma.holiday.findUnique({ where: { institutionId_date: { institutionId: c.institutionId, date } } });
    const dow = date.getUTCDay() || 7;
    const entry = holiday ? undefined : allocation.timetable.find((t) => t.dayOfWeek === dow && t.startTime === body.startTime);
    const endTime = entry?.endTime ?? body.endTime;
    if (!endTime) throw new BadRequestException('This is not a timetabled slot: give endTime to open an extra session.');
    if (endTime <= body.startTime) throw new BadRequestException('endTime must be after startTime.');

    const s = await prisma.classSession.upsert({
      where: { allocationId_date_startTime: { allocationId: allocation.id, date, startTime: body.startTime } },
      update: {},
      create: {
        institutionId: c.institutionId, allocationId: allocation.id, timetableEntryId: entry?.id, date,
        startTime: body.startTime, endTime, kind: entry ? 'SCHEDULED' : 'EXTRA',
      },
    });
    return this.getSession(session, s.id);
  }

  async getSession(session: AuthSession, id: string) {
    const s = await this.mySession(await this.ctx(session), id);
    return {
      id: s.id, date: isoDate(s.date), startTime: s.startTime, endTime: s.endTime, kind: s.kind, status: s.status,
      allocationId: s.allocationId, subject: s.allocation.subject,
      group: { id: s.allocation.teachingGroup.id, name: s.allocation.teachingGroup.name, kind: s.allocation.teachingGroup.kind },
    };
  }

  async setStatus(session: AuthSession, id: string, status: 'SCHEDULED' | 'CANCELLED') {
    const c = await this.ctx(session);
    await this.mySession(c, id);
    if (status === 'CANCELLED' && (await prisma.attendanceRecord.count({ where: { classSessionId: id } })))
      throw new ConflictException('Attendance was already submitted for this session, so it cannot be cancelled.');
    await prisma.classSession.update({ where: { id }, data: { status } });
    return this.getSession(session, id);
  }

  /** Current roster of a session's teaching group, ordered by USN. */
  rosterOf(c: Ctx, s: { allocation: { termId: string; teachingGroup: GroupRef } }) {
    return prisma.student.findMany({
      where: rosterWhere(c.institutionId, s.allocation.termId, [s.allocation.teachingGroup]),
      select: { id: true, usn: true, name: true },
      orderBy: { usn: 'asc' },
    });
  }

  async roster(session: AuthSession, id: string) {
    const c = await this.ctx(session);
    const s = await this.mySession(c, id);
    const students = await this.rosterOf(c, s);
    return { sessionId: s.id, group: { name: s.allocation.teachingGroup.name, kind: s.allocation.teachingGroup.kind }, count: students.length, students };
  }

  async calendar(session: AuthSession) {
    const c = await this.ctx(session);
    const term = await this.currentTerm(c.institutionId);
    const holidays = await prisma.holiday.findMany({
      where: { institutionId: c.institutionId, date: { gte: term.startDate, lte: term.endDate } },
      orderBy: { date: 'asc' },
    });
    return {
      term: { id: term.id, name: term.name, startDate: isoDate(term.startDate), endDate: isoDate(term.endDate) },
      holidays: holidays.map((h) => ({ date: isoDate(h.date), name: h.name })),
    };
  }

  private async myStudentsWhere(c: Ctx) {
    const term = await this.currentTerm(c.institutionId);
    const allocations = await this.myAllocations(c, term.id);
    return { term, where: rosterWhere(c.institutionId, term.id, allocations.map((a) => a.teachingGroup)) };
  }

  async students(session: AuthSession, q?: string) {
    const c = await this.ctx(session);
    const { where } = await this.myStudentsWhere(c);
    const search: Prisma.StudentWhereInput = q ? { OR: [{ usn: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } : {};
    // shortcut: capped at 500 rows, no cursor pagination; add it when one faculty's rosters exceed that.
    return prisma.student.findMany({ where: { AND: [where, search] }, select: { id: true, usn: true, name: true }, orderBy: { usn: 'asc' }, take: 500 });
  }

  async student(session: AuthSession, id: string) {
    const c = await this.ctx(session);
    const { term, where } = await this.myStudentsWhere(c);
    const s = await prisma.student.findFirst({
      where: { AND: [where, { id }] },
      select: {
        id: true, usn: true, name: true, email: true,
        enrollments: { where: { termId: term.id }, select: { status: true, section: { select: { semesterNumber: true, name: true, department: { select: { code: true, name: true } } } } } },
        groupMembers: { where: { group: { termId: term.id } }, select: { group: { select: { id: true, name: true, kind: true } } } },
      },
    });
    // Outside the faculty's rosters looks the same as not existing.
    if (!s) throw new NotFoundException('Student not found.');
    // Attendance in the caller's own classes only, one line per subject and group.
    const records = await prisma.attendanceRecord.findMany({
      where: { studentId: s.id, classSession: { allocation: { facultyProfileId: c.facultyId, termId: term.id } } },
      select: { status: true, classSession: { select: { allocation: { select: { id: true, subject: { select: { code: true, name: true } }, teachingGroup: { select: { name: true } } } } } } },
    });
    const bySubject = new Map<string, { allocationId: string; subject: { code: string; name: string }; group: string; present: number; held: number }>();
    for (const r of records) {
      const a = r.classSession.allocation;
      const row = bySubject.get(a.id) ?? { allocationId: a.id, subject: a.subject, group: a.teachingGroup.name, present: 0, held: 0 };
      row.held++;
      if (r.status === 'PRESENT') row.present++;
      bySubject.set(a.id, row);
    }
    const attendance = [...bySubject.values()]
      .sort((x, y) => x.subject.code.localeCompare(y.subject.code))
      .map((row) => ({ ...row, percentage: Math.round((row.present / row.held) * 1000) / 10 }));
    const { enrollments, groupMembers, ...rest } = s;
    return { ...rest, enrollment: enrollments[0] ?? null, groups: groupMembers.map((m) => m.group), attendance };
  }
}

@Controller()
export class AcademicController {
  constructor(private readonly academic: AcademicService) {}

  @Get('faculty/me/academic-context')
  context(@Session() s: AuthSession) {
    return this.academic.context(s);
  }

  @Get('timetable')
  timetable(@Session() s: AuthSession, @Query(new ZodPipe(rangeSchema)) range: z.infer<typeof rangeSchema>) {
    return this.academic.timetable(s, range);
  }

  @Get('timetable/today')
  today(@Session() s: AuthSession) {
    return this.academic.today(s);
  }

  @Get('academic-calendar')
  calendar(@Session() s: AuthSession) {
    return this.academic.calendar(s);
  }

  @Post('class-sessions')
  createSession(@Session() s: AuthSession, @Body(new ZodPipe(createSessionSchema)) body: z.infer<typeof createSessionSchema>) {
    return this.academic.createSession(s, body);
  }

  @Get('class-sessions/:id')
  getSession(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.academic.getSession(s, id);
  }

  @Patch('class-sessions/:id/status')
  setStatus(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(statusSchema)) body: z.infer<typeof statusSchema>) {
    return this.academic.setStatus(s, id, body.status);
  }

  @Get('class-sessions/:id/roster')
  roster(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.academic.roster(s, id);
  }

  @Get('students')
  students(@Session() s: AuthSession, @Query(new ZodPipe(studentQuerySchema)) query: z.infer<typeof studentQuerySchema>) {
    return this.academic.students(s, query.q);
  }

  @Get('students/:id')
  student(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.academic.student(s, id);
  }
}

@Module({ imports: [FacultyModule], controllers: [AcademicController], providers: [AcademicService], exports: [AcademicService] })
export class AcademicModule {}
