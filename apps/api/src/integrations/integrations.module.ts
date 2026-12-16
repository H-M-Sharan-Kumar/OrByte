import {
  Body, type CanActivate, Controller, type ExecutionContext, Get, HttpCode, Injectable, Logger, Module, NotFoundException, type OnApplicationBootstrap,
  type OnModuleDestroy, Param, ParseUUIDPipe, Post, Query, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AcademicModule, AcademicService } from '../academic/academic.module.js';
import { isoDate, localDate } from '../academic/schedule.js';
import { ZodPipe } from '../common/http.js';
import { env } from '../config.js';
import { prisma } from '../prisma/client.js';

const MAX_ATTEMPTS = 8;
const backoffMs = (attempt: number) => Math.min(2 ** attempt * 15_000, 3_600_000); // 30 s, 1 min, 2 min … capped at 1 h

/** Signature n8n checks: hex HMAC-SHA256 of "<unix seconds>.<raw body>" with N8N_SIGNING_SECRET. */
export const sign = (secret: string, timestamp: string, body: string) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/**
 * Delivers committed outbox events to the n8n events webhook (WORKFLOWS_N8N §8).
 * The event carries ids only; n8n fetches the purpose-limited message from /internal/notifications/:eventId.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(OutboxRelay.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  onApplicationBootstrap() {
    // shortcut: in-process poller for a single API instance; move to a BullMQ worker with SKIP LOCKED claims when the API runs more than one instance.
    if (env.N8N_EVENTS_WEBHOOK_URL && env.NODE_ENV !== 'test') this.timer = setInterval(() => void this.relay().catch((e) => this.log.error(e)), 5_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async relay(target = { url: env.N8N_EVENTS_WEBHOOK_URL, secret: env.N8N_SIGNING_SECRET }, now = new Date()) {
    const result = { sent: 0, failed: 0 };
    if (!target.url || !target.secret || this.running) return result;
    this.running = true;
    try {
      const due = await prisma.outboxEvent.findMany({
        where: { dispatchedAt: null, attempts: { lt: MAX_ATTEMPTS }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        orderBy: { createdAt: 'asc' },
        take: 20,
      });
      for (const e of due) {
        const body = JSON.stringify({ eventId: e.id, eventType: e.type, occurredAt: e.createdAt.toISOString(), institutionId: e.institutionId });
        const timestamp = String(Math.floor(now.getTime() / 1000));
        let error: string;
        let permanent = false;
        try {
          const res = await fetch(target.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-orbyte-event-id': e.id, 'x-orbyte-timestamp': timestamp, 'x-orbyte-signature': `sha256=${sign(target.secret, timestamp, body)}` },
            body,
            signal: AbortSignal.timeout(10_000),
          });
          if (res.ok) {
            await prisma.outboxEvent.update({ where: { id: e.id }, data: { dispatchedAt: now, attempts: { increment: 1 }, lastError: null } });
            result.sent++;
            continue;
          }
          error = `HTTP ${res.status}`;
          // A 4xx other than timeout/rate-limit will not get better by retrying (WORKFLOWS_N8N §8).
          permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
        const attempts = permanent ? MAX_ATTEMPTS : e.attempts + 1;
        await prisma.outboxEvent.update({ where: { id: e.id }, data: { attempts, lastError: error.slice(0, 500), nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)) } });
        if (attempts >= MAX_ATTEMPTS) this.log.error(`Outbox event ${e.id} (${e.type}) gave up after ${attempts} attempts: ${error}`);
        result.failed++;
      }
    } finally {
      this.running = false;
    }
    return result;
  }
}

/** /internal/* is for n8n only: a bearer service token, compared in constant time. Without a configured token the API does not exist. */
@Injectable()
export class ServiceTokenGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const token = env.N8N_SERVICE_TOKEN;
    if (!token) throw new NotFoundException();
    const header: string = ctx.switchToHttp().getRequest().headers.authorization ?? '';
    const given = header.startsWith('Bearer ') ? header.slice(7) : '';
    const digest = (s: string) => createHash('sha256').update(s).digest();
    if (!timingSafeEqual(digest(given), digest(token))) throw new UnauthorizedException('Invalid service token.');
    return true;
  }
}

type Payload = Record<string, string | undefined>;
type MarkValue = { marks: number | null; absent: boolean };
const statusWord = (s?: string) => (s === 'PRESENT' ? 'Present' : 'Absent');
const markWord = (m: MarkValue) => (m.absent ? 'Absent' : String(m.marks));
const addDays = (iso: string, n: number) => isoDate(new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5));

const deliverySchema = z
  .object({
    channel: z.enum(['email', 'whatsapp']),
    status: z.enum(['sent', 'failed', 'skipped']),
    providerMessageId: z.string().max(200).optional(),
    error: z.string().max(500).optional(),
  })
  .strict();
const remindersSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').optional() });

@Injectable()
export class NotificationsService {
  constructor(private readonly academic: AcademicService) {}

  private link = (path: string) => `${env.WEB_APP_URL}${path}`;

  /** The message for one event, composed here so n8n only delivers (D7: faculty are the only recipients in v1). */
  async notification(eventId: string) {
    const e = await prisma.outboxEvent.findUnique({ where: { id: eventId } });
    if (!e) throw new NotFoundException('Event not found.');
    const p = e.payload as Payload;
    const none = (reason: string) => ({ eventId, eventType: e.type, deliver: false as const, reason });
    const message = (recipient: { name: string; email: string }, subject: string, text: string, path: string) => ({
      eventId, eventType: e.type, deliver: true as const, channel: 'email' as const, recipient, subject, text, url: this.link(path),
    });

    if (e.type === 'attendance.submitted' || e.type === 'attendance.corrected') {
      const s = await prisma.classSession.findUnique({
        where: { id: p.classSessionId },
        include: { allocation: { include: { subject: true, teachingGroup: true, faculty: { include: { user: true } } } }, records: { select: { status: true } } },
      });
      if (!s) return none('The class session no longer exists.');
      const a = s.allocation;
      if (!a.faculty.active) return none('The faculty member is inactive.');
      const recipient = { name: a.faculty.user.name, email: a.faculty.user.email };
      const where = `${a.subject.name} (${a.subject.code}), ${a.teachingGroup.name}, ${isoDate(s.date)} ${s.startTime}`;
      if (e.type === 'attendance.submitted') {
        const absent = s.records.filter((r) => r.status === 'ABSENT').length;
        return message(recipient, `Attendance saved: ${a.subject.code} ${a.teachingGroup.name}, ${isoDate(s.date)}`,
          `Attendance for ${where} is saved: ${s.records.length - absent} present, ${absent} absent out of ${s.records.length}.`, `/attendance/${s.id}`);
      }
      const usn = (await prisma.student.findUnique({ where: { id: p.studentId }, select: { usn: true } }))?.usn ?? 'a student';
      return message(recipient, `Attendance corrected: ${usn}, ${a.subject.code} ${isoDate(s.date)}`,
        `You changed ${usn} from ${statusWord(p.from)} to ${statusWord(p.to)} for ${where}. Reason: ${p.reason}`, `/attendance/${s.id}`);
    }

    if (e.type === 'marks.submitted' || e.type === 'marks.corrected') {
      const a = await prisma.assessment.findUnique({
        where: { id: p.assessmentId },
        include: { allocation: { include: { subject: true, teachingGroup: true, faculty: { include: { user: true } } } }, marks: { select: { absent: true } } },
      });
      if (!a) return none('The assessment no longer exists.');
      const al = a.allocation;
      if (!al.faculty.active) return none('The faculty member is inactive.');
      const recipient = { name: al.faculty.user.name, email: al.faculty.user.email };
      const what = `${a.name}, ${al.subject.name} (${al.subject.code}), ${al.teachingGroup.name}`;
      if (e.type === 'marks.submitted') {
        return message(recipient, `Marks submitted: ${a.name}, ${al.subject.code} ${al.teachingGroup.name}`,
          `Marks for ${what} are submitted: ${a.marks.length} students, ${a.marks.filter((m) => m.absent).length} absent.`, `/marks/${a.id}`);
      }
      const change = e.payload as { studentId: string; from: MarkValue; to: MarkValue; reason: string };
      const usn = (await prisma.student.findUnique({ where: { id: change.studentId }, select: { usn: true } }))?.usn ?? 'a student';
      return message(recipient, `Mark corrected: ${usn}, ${a.name}`,
        `You changed ${usn}'s mark in ${what} from ${markWord(change.from)} to ${markWord(change.to)}. Reason: ${change.reason}`, `/marks/${a.id}`);
    }

    return none('No notification is configured for this event type.');
  }

  /** n8n reports what happened to a send; kept in the audit trail with the provider's message id (§8). */
  async recordDelivery(eventId: string, body: z.infer<typeof deliverySchema>) {
    const e = await prisma.outboxEvent.findUnique({ where: { id: eventId } });
    if (!e) throw new NotFoundException('Event not found.');
    await prisma.auditLog.create({ data: { institutionId: e.institutionId, actorUserId: null, action: `notification.${body.status}`, entityType: 'outbox_event', entityId: e.id, data: body } });
    return { recorded: true };
  }

  /**
   * One reminder per faculty member with something pending: classes from the last 7 days that ended without attendance,
   * and draft assessments. Faculty with nothing pending get no message.
   */
  async dailyReminders(date?: string, now = new Date()) {
    const institutions = await prisma.institution.findMany({ where: { terms: { some: { isCurrent: true } } } });
    const reminders = [];
    for (const inst of institutions) {
      const today = date ?? localDate(inst.timezone, now);
      // Classes on the reminder date count once they have ended; with an explicit date, the whole day counts.
      const nowTime = date ? '24:00' : new Intl.DateTimeFormat('en-GB', { timeZone: inst.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
      const faculty = await prisma.facultyProfile.findMany({ where: { institutionId: inst.id, active: true }, include: { user: true } });
      for (const f of faculty) {
        const ctx = { facultyId: f.id, institutionId: inst.id, timezone: inst.timezone };
        const classes = (await this.academic.timetableFor(ctx, { from: addDays(today, -6), to: today })).filter(
          (c) => c.status !== 'CANCELLED' && !c.attendanceTaken && (c.date < today || c.endTime <= nowTime),
        );
        const drafts = await prisma.assessment.findMany({
          where: { status: 'DRAFT', allocation: { facultyProfileId: f.id, active: true } },
          include: { allocation: { include: { subject: true, teachingGroup: true } } },
          orderBy: { createdAt: 'asc' },
        });
        if (!classes.length && !drafts.length) continue;
        const lines = [
          ...classes.map((c) => `- Attendance: ${c.subject.code} ${c.group.name}, ${c.date} ${c.startTime}`),
          ...drafts.map((d) => `- Marks: ${d.name}, ${d.allocation.subject.code} ${d.allocation.teachingGroup.name} (draft)`),
        ];
        const parts = [
          classes.length ? `${classes.length} ${classes.length === 1 ? 'class needs' : 'classes need'} attendance` : null,
          drafts.length ? `${drafts.length} marks ${drafts.length === 1 ? 'draft' : 'drafts'} to submit` : null,
        ].filter(Boolean);
        reminders.push({
          channel: 'email' as const,
          recipient: { name: f.user.name, email: f.user.email },
          subject: `OrByte: ${parts.join(', ')}`,
          text: `Good morning, ${f.user.name}. Still to do:\n${lines.join('\n')}`,
          url: this.link('/'),
          pending: { classes: classes.length, drafts: drafts.length },
        });
      }
    }
    return { reminders };
  }
}

@Controller('internal')
@AllowAnonymous() // no user session: n8n authenticates with the service token instead
@UseGuards(ServiceTokenGuard)
export class InternalController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications/:eventId')
  notification(@Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.notifications.notification(eventId);
  }

  @Post('notifications/:eventId/delivery')
  @HttpCode(200)
  delivery(@Param('eventId', ParseUUIDPipe) eventId: string, @Body(new ZodPipe(deliverySchema)) body: z.infer<typeof deliverySchema>) {
    return this.notifications.recordDelivery(eventId, body);
  }

  @Get('reminders/daily')
  reminders(@Query(new ZodPipe(remindersSchema)) q: z.infer<typeof remindersSchema>) {
    return this.notifications.dailyReminders(q.date);
  }
}

@Module({ imports: [AcademicModule], controllers: [InternalController], providers: [OutboxRelay, NotificationsService, ServiceTokenGuard], exports: [OutboxRelay] })
export class IntegrationsModule {}
