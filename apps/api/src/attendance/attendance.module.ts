import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe,
  Patch, Post, Query, StreamableFile,
} from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { AcademicModule, AcademicService, type Ctx } from '../academic/academic.module.js';
import { isoDate, localDate } from '../academic/schedule.js';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../prisma/client.js';
import { hasIssues, parseAttendance, statusesFor, type RosterStudent } from './parser.js';

const PREVIEW_TTL_MS = 30 * 60 * 1000;
// shortcut: fixed 75% threshold (common university rule); make it an institution setting when one asks for another value.
const LOW_ATTENDANCE_THRESHOLD = 75;
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');
const status = z.enum(['PRESENT', 'ABSENT']);

const previewSchema = z
  .object({
    mode: z.enum(['ABSENT', 'PRESENT']).optional(),
    text: z.string().max(5000).optional(),
    statuses: z.array(z.object({ studentId: z.string().uuid(), status })).max(1000).optional(),
  })
  .strict()
  .refine((b) => (b.text === undefined) !== (b.statuses === undefined), 'send either text or statuses');
const confirmSchema = z
  .object({ previewId: z.string().uuid(), idempotencyKey: z.string().min(8).max(100), confirmation: z.literal(true, { message: 'confirmation must be true' }) })
  .strict();
const correctSchema = z.object({ status, reason: z.string().trim().min(5, 'give a reason of at least 5 characters').max(500) }).strict();
const registerSchema = z.object({ allocationId: z.string().uuid(), from: ymd.optional(), to: ymd.optional() });
const absenteesSchema = z.object({ date: ymd.optional() });

type Snapshot = { studentId: string; status: 'PRESENT' | 'ABSENT' }[];
const userId = (s: AuthSession) => s.user.id;

@Injectable()
export class AttendanceService {
  constructor(private readonly academic: AcademicService) {}

  /** Session must be the caller's, not cancelled and not in the future. */
  private async openSession(c: Ctx, sessionId: string) {
    const s = await this.academic.mySession(c, sessionId);
    if (s.status === 'CANCELLED') throw new ConflictException('This class session is cancelled.');
    if (isoDate(s.date) > localDate(c.timezone)) throw new BadRequestException('Attendance cannot be taken for a future class.');
    return s;
  }

  private async assertNotSubmitted(sessionId: string) {
    if (await prisma.attendanceRecord.count({ where: { classSessionId: sessionId } }))
      throw new ConflictException('Attendance for this class is already submitted. Correct individual records instead.');
  }

  /** C1/C2: every preview (text or grid edits) is persisted as a new revision; confirm commits exactly that revision. */
  async preview(session: AuthSession, sessionId: string, body: z.infer<typeof previewSchema>) {
    const c = await this.academic.ctx(session);
    const s = await this.openSession(c, sessionId);
    await this.assertNotSubmitted(sessionId);
    const roster: RosterStudent[] = await this.academic.rosterOf(c, s);
    if (!roster.length) throw new ConflictException('This class has no students on its roster.');

    let statuses: Snapshot;
    let parsed: ReturnType<typeof parseAttendance> | undefined;
    if (body.text !== undefined) {
      parsed = parseAttendance(body.text, roster, body.mode);
      statuses = statusesFor(parsed, roster);
    } else {
      const ids = new Set(roster.map((r) => r.id));
      const given = new Map(body.statuses!.map((x) => [x.studentId, x.status]));
      const outside = body.statuses!.filter((x) => !ids.has(x.studentId)).map((x) => x.studentId);
      const missing = roster.filter((r) => !given.has(r.id)).map((r) => r.usn);
      if (outside.length || missing.length || given.size !== body.statuses!.length)
        throw new BadRequestException({
          message: 'Statuses must cover every student on the roster exactly once.',
          details: [...outside.map((id) => ({ path: 'statuses', message: `${id} is not on this roster` })), ...missing.map((u) => ({ path: 'statuses', message: `${u} is missing` }))],
        });
      statuses = roster.map((r) => ({ studentId: r.id, status: given.get(r.id)! }));
    }

    const byId = new Map(roster.map((r) => [r.id, r]));
    const absent = statuses.filter((x) => x.status === 'ABSENT').length;
    const result = {
      sessionId,
      mode: parsed?.mode ?? 'MANUAL',
      matched: (parsed?.listedIds ?? []).map((id) => ({ studentId: id, fullUsn: byId.get(id)!.usn, studentName: byId.get(id)!.name, status: parsed!.mode })),
      unmatchedSuffixes: parsed?.unmatched ?? [],
      duplicateSuffixes: parsed?.duplicates ?? [],
      ambiguousSuffixes: parsed?.ambiguous ?? [],
      invalidTokens: parsed?.invalid ?? [],
      errors: parsed?.errors ?? [],
      summary: { total: roster.length, present: roster.length - absent, absent },
      students: statuses.map((x) => ({ ...x, usn: byId.get(x.studentId)!.usn, name: byId.get(x.studentId)!.name })),
      requiresConfirmation: true,
      previewId: null as string | null,
      revision: null as number | null,
    };
    // Never persist a preview that has problems: the faculty must fix the input first.
    if (parsed && hasIssues(parsed)) return result;

    const created = await prisma.$transaction(async (tx) => {
      await tx.attendanceSubmission.updateMany({ where: { classSessionId: sessionId, status: 'PREVIEWED' }, data: { status: 'SUPERSEDED' } });
      const last = await tx.attendanceSubmission.aggregate({ where: { classSessionId: sessionId }, _max: { revision: true } });
      return tx.attendanceSubmission.create({
        data: {
          institutionId: c.institutionId, classSessionId: sessionId, facultyProfileId: c.facultyId,
          revision: (last._max.revision ?? 0) + 1,
          inputMode: parsed ? (parsed.mode === 'ABSENT' ? 'ABSENT_LIST' : 'PRESENT_LIST') : 'MANUAL',
          sourceText: body.text, statuses, expiresAt: new Date(Date.now() + PREVIEW_TTL_MS),
        },
      });
    });
    return { ...result, previewId: created.id, revision: created.revision };
  }

  async confirm(session: AuthSession, sessionId: string, body: z.infer<typeof confirmSchema>) {
    const c = await this.academic.ctx(session);
    const s = await this.openSession(c, sessionId);

    // Idempotent retry: the same key returns the already committed result.
    const replay = await prisma.attendanceSubmission.findUnique({ where: { idempotencyKey: body.idempotencyKey } });
    if (replay) {
      if (replay.classSessionId !== sessionId || replay.facultyProfileId !== c.facultyId) throw new ConflictException('This idempotencyKey was already used for another request.');
      return this.get(session, sessionId);
    }

    const sub = await prisma.attendanceSubmission.findFirst({ where: { id: body.previewId, classSessionId: sessionId, facultyProfileId: c.facultyId } });
    if (!sub) throw new NotFoundException('Preview not found.');
    if (sub.status === 'SUBMITTED') throw new ConflictException('This preview was already submitted.');
    if (sub.status === 'SUPERSEDED') throw new ConflictException('A newer preview exists. Confirm the latest preview.');
    if (sub.expiresAt < new Date()) throw new ConflictException('This preview has expired. Preview the attendance again.');
    await this.assertNotSubmitted(sessionId);

    // Revalidate against the roster as it is now (API_SPEC §6: never trust the earlier result blindly).
    const snapshot = sub.statuses as Snapshot;
    const roster = await this.academic.rosterOf(c, s);
    const now = new Set(roster.map((r) => r.id));
    if (now.size !== snapshot.length || snapshot.some((x) => !now.has(x.studentId)))
      throw new ConflictException('The class roster changed since the preview. Preview the attendance again.');

    const institution = await prisma.institution.findUniqueOrThrow({ where: { id: c.institutionId } });
    const confirmedAt = new Date();
    const correctableUntil = new Date(confirmedAt.getTime() + institution.attendanceCorrectionDays * 864e5);
    try {
      await prisma.$transaction(async (tx) => {
        const won = await tx.attendanceSubmission.updateMany({
          where: { id: sub.id, status: 'PREVIEWED' },
          data: { status: 'SUBMITTED', idempotencyKey: body.idempotencyKey, confirmedAt, correctableUntil },
        });
        if (won.count !== 1) throw new ConflictException('This preview was already submitted.');
        await tx.attendanceRecord.createMany({
          data: snapshot.map((x) => ({
            institutionId: c.institutionId, classSessionId: sessionId, studentId: x.studentId, submissionId: sub.id,
            status: x.status, updatedByFacultyId: c.facultyId,
          })),
        });
        const absentIds = snapshot.filter((x) => x.status === 'ABSENT').map((x) => x.studentId);
        await tx.auditLog.create({
          data: {
            institutionId: c.institutionId, actorUserId: userId(session), action: 'attendance.submitted', entityType: 'class_session', entityId: sessionId,
            data: { submissionId: sub.id, revision: sub.revision, inputMode: sub.inputMode, total: snapshot.length, absent: absentIds.length },
          },
        });
        await tx.outboxEvent.create({
          data: {
            institutionId: c.institutionId, type: 'attendance.submitted',
            payload: { classSessionId: sessionId, allocationId: s.allocationId, date: isoDate(s.date), facultyProfileId: c.facultyId, absentStudentIds: absentIds },
          },
        });
      });
    } catch (e) {
      // Two confirms racing: the unique (session, student) or idempotency key constraint stops the second.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Attendance for this class is already submitted.');
      throw e;
    }
    return this.get(session, sessionId);
  }

  async get(session: AuthSession, sessionId: string) {
    const c = await this.academic.ctx(session);
    await this.academic.mySession(c, sessionId);
    const records = await prisma.attendanceRecord.findMany({
      where: { classSessionId: sessionId },
      include: { student: { select: { usn: true, name: true } }, submission: true },
      orderBy: { student: { usn: 'asc' } },
    });
    const sub = records[0]?.submission;
    const absent = records.filter((r) => r.status === 'ABSENT').length;
    return {
      sessionId,
      submitted: records.length > 0,
      submission: sub
        ? { id: sub.id, revision: sub.revision, inputMode: sub.inputMode, confirmedAt: sub.confirmedAt, correctableUntil: sub.correctableUntil, correctable: !!sub.correctableUntil && sub.correctableUntil > new Date() }
        : null,
      summary: { total: records.length, present: records.length - absent, absent },
      records: records.map((r) => ({ id: r.id, studentId: r.studentId, usn: r.student.usn, name: r.student.name, status: r.status, version: r.version })),
    };
  }

  /** D2: faculty self-correct inside the window, with a reason; the prior value is kept in attendance_record_versions. */
  async correct(session: AuthSession, recordId: string, body: z.infer<typeof correctSchema>) {
    const c = await this.academic.ctx(session);
    const record = await prisma.attendanceRecord.findFirst({
      where: { id: recordId, institutionId: c.institutionId, classSession: { allocation: { facultyProfileId: c.facultyId } } },
      include: { submission: true },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');
    const until = record.submission.correctableUntil;
    if (!until || until <= new Date())
      throw new ConflictException(`The correction window for this class closed${until ? ` on ${isoDate(until)}` : ''}. Ask an operator to reopen it.`);
    if (record.status === body.status) throw new BadRequestException(`The student is already marked ${body.status}.`);

    await prisma.$transaction(async (tx) => {
      // Optimistic concurrency: fails if someone else corrected it after we read it.
      const updated = await tx.attendanceRecord.updateMany({
        where: { id: record.id, version: record.version },
        data: { status: body.status, version: record.version + 1, updatedByFacultyId: c.facultyId },
      });
      if (updated.count !== 1) throw new ConflictException('This record was changed by someone else. Reload and try again.');
      await tx.attendanceRecordVersion.create({
        data: { recordId: record.id, version: record.version, previousStatus: record.status, newStatus: body.status, reason: body.reason, changedByFacultyId: c.facultyId },
      });
      const change = { recordId: record.id, classSessionId: record.classSessionId, studentId: record.studentId, from: record.status, to: body.status, reason: body.reason };
      await tx.auditLog.create({ data: { institutionId: c.institutionId, actorUserId: userId(session), action: 'attendance.corrected', entityType: 'attendance_record', entityId: record.id, data: change } });
      await tx.outboxEvent.create({ data: { institutionId: c.institutionId, type: 'attendance.corrected', payload: change } });
    });
    const after = await prisma.attendanceRecord.findUniqueOrThrow({ where: { id: record.id }, include: { versions: { orderBy: { version: 'asc' } } } });
    return {
      id: after.id, status: after.status, version: after.version,
      history: after.versions.map((v) => ({ version: v.version, previousStatus: v.previousStatus, newStatus: v.newStatus, reason: v.reason, changedAt: v.changedAt })),
    };
  }

  /** Sessions × students matrix for one of the caller's allocations, with per-student percentages. */
  async register(session: AuthSession, q: z.infer<typeof registerSchema>) {
    const c = await this.academic.ctx(session);
    const allocation = await prisma.subjectAllocation.findFirst({
      where: { id: q.allocationId, institutionId: c.institutionId, facultyProfileId: c.facultyId },
      include: { subject: true, teachingGroup: true, term: true },
    });
    if (!allocation) throw new NotFoundException('Allocation not found.');
    const date = { gte: q.from ? new Date(`${q.from}T00:00:00Z`) : undefined, lte: q.to ? new Date(`${q.to}T00:00:00Z`) : undefined };
    const sessions = await prisma.classSession.findMany({
      where: { allocationId: allocation.id, date, records: { some: {} } },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      include: { records: { select: { studentId: true, status: true } } },
    });
    const roster = await this.academic.rosterOf(c, { allocation });
    // Students who left the group still appear for the sessions they attended.
    const rosterIds = new Set(roster.map((r) => r.id));
    const extraIds = [...new Set(sessions.flatMap((s) => s.records.map((r) => r.studentId)))].filter((id) => !rosterIds.has(id));
    const extra = extraIds.length ? await prisma.student.findMany({ where: { id: { in: extraIds } }, select: { id: true, usn: true, name: true } }) : [];
    const students = [...roster, ...extra].sort((a, b) => a.usn.localeCompare(b.usn));

    const cell = new Map(sessions.flatMap((s) => s.records.map((r) => [`${s.id}|${r.studentId}`, r.status])));
    return {
      allocation: { id: allocation.id, subject: { code: allocation.subject.code, name: allocation.subject.name }, group: allocation.teachingGroup.name, term: allocation.term.name },
      sessions: sessions.map((s) => ({ id: s.id, date: isoDate(s.date), startTime: s.startTime })),
      students: students.map((st) => {
        const statuses = sessions.map((s) => cell.get(`${s.id}|${st.id}`) ?? null);
        const held = statuses.filter((x) => x !== null).length;
        const present = statuses.filter((x) => x === 'PRESENT').length;
        return { id: st.id, usn: st.usn, name: st.name, statuses, present, held, percentage: held ? Math.round((present / held) * 1000) / 10 : null };
      }),
    };
  }

  async analytics(session: AuthSession, q: z.infer<typeof registerSchema>) {
    const r = await this.register(session, q);
    const pcts = r.students.map((s) => s.percentage).filter((p): p is number => p !== null);
    return {
      allocation: r.allocation,
      sessionsHeld: r.sessions.length,
      averagePercentage: pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null,
      threshold: LOW_ATTENDANCE_THRESHOLD,
      belowThreshold: r.students
        .filter((s) => s.percentage !== null && s.percentage < LOW_ATTENDANCE_THRESHOLD)
        .map((s) => ({ id: s.id, usn: s.usn, name: s.name, percentage: s.percentage, present: s.present, held: s.held })),
    };
  }

  async absentees(session: AuthSession, date?: string) {
    const c = await this.academic.ctx(session);
    const day = date ?? localDate(c.timezone);
    const sessions = await prisma.classSession.findMany({
      where: { institutionId: c.institutionId, date: new Date(`${day}T00:00:00Z`), allocation: { facultyProfileId: c.facultyId }, records: { some: {} } },
      include: {
        allocation: { include: { subject: { select: { code: true, name: true } }, teachingGroup: { select: { name: true } } } },
        records: { where: { status: 'ABSENT' }, include: { student: { select: { id: true, usn: true, name: true } } }, orderBy: { student: { usn: 'asc' } } },
      },
      orderBy: { startTime: 'asc' },
    });
    return {
      date: day,
      classes: sessions.map((s) => ({
        sessionId: s.id, startTime: s.startTime, subject: s.allocation.subject, group: s.allocation.teachingGroup.name,
        absentees: s.records.map((r) => r.student),
      })),
    };
  }

  async exportRegister(session: AuthSession, q: z.infer<typeof registerSchema>) {
    const r = await this.register(session, q);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Attendance');
    ws.addRow([`${r.allocation.subject.code} ${r.allocation.subject.name}`, r.allocation.group, r.allocation.term]);
    ws.addRow([]);
    const header = ws.addRow(['USN', 'Name', ...r.sessions.map((s) => `${s.date} ${s.startTime}`), 'Present', 'Held', '%']);
    header.font = { bold: true };
    for (const s of r.students) {
      // Values are plain strings/numbers, never formulas, so names cannot inject spreadsheet formulas.
      ws.addRow([s.usn, s.name, ...s.statuses.map((x) => (x === 'PRESENT' ? 'P' : x === 'ABSENT' ? 'A' : '')), s.present, s.held, s.percentage ?? '']);
    }
    ws.getColumn(1).width = 14;
    ws.getColumn(2).width = 28;
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const name = `attendance-${r.allocation.subject.code}-${r.allocation.group}`.replace(/[^\w.-]+/g, '_');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${name}.xlsx"`,
    });
  }
}

@Controller()
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Post('class-sessions/:id/attendance/preview')
  preview(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(previewSchema)) body: z.infer<typeof previewSchema>) {
    return this.attendance.preview(s, id, body);
  }

  @Post('class-sessions/:id/attendance/confirm')
  confirm(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(confirmSchema)) body: z.infer<typeof confirmSchema>) {
    return this.attendance.confirm(s, id, body);
  }

  @Get('class-sessions/:id/attendance')
  get(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.get(s, id);
  }

  @Patch('attendance/:id')
  correct(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(correctSchema)) body: z.infer<typeof correctSchema>) {
    return this.attendance.correct(s, id, body);
  }

  @Get('attendance/register')
  register(@Session() s: AuthSession, @Query(new ZodPipe(registerSchema)) q: z.infer<typeof registerSchema>) {
    return this.attendance.register(s, q);
  }

  @Get('attendance/register/export')
  exportRegister(@Session() s: AuthSession, @Query(new ZodPipe(registerSchema)) q: z.infer<typeof registerSchema>) {
    return this.attendance.exportRegister(s, q);
  }

  @Get('attendance/analytics')
  analytics(@Session() s: AuthSession, @Query(new ZodPipe(registerSchema)) q: z.infer<typeof registerSchema>) {
    return this.attendance.analytics(s, q);
  }

  @Get('attendance/absentees')
  absentees(@Session() s: AuthSession, @Query(new ZodPipe(absenteesSchema)) q: z.infer<typeof absenteesSchema>) {
    return this.attendance.absentees(s, q.date);
  }
}

@Module({ imports: [AcademicModule], controllers: [AttendanceController], providers: [AttendanceService], exports: [AttendanceService] })
export class AttendanceModule {}
