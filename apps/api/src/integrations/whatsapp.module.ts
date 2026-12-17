import { Body, Controller, Headers, HttpCode, HttpException, Injectable, Logger, Module, Post, UseGuards } from '@nestjs/common';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { z } from 'zod';
import { AcademicModule, AcademicService } from '../academic/academic.module.js';
import { localDate } from '../academic/schedule.js';
import { AttendanceModule, AttendanceService } from '../attendance/attendance.module.js';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { prisma } from '../prisma/client.js';
import { ServiceTokenGuard } from './integrations.module.js';

// What n8n section 3 forwards: the raw Meta `messages` webhook value (automation/README.md).
const inboundSchema = z.object({
  source: z.string().max(100).optional(),
  providerMessageId: z.string().min(1).max(200),
  receivedAt: z.string().optional(),
  event: z.object({
    messages: z.array(z.object({ id: z.string().optional(), from: z.string().max(20), type: z.string().max(30), text: z.object({ body: z.string().max(4000) }).optional() })).min(1),
  }).passthrough(),
});
type Inbound = z.infer<typeof inboundSchema>;

const HELP = [
  'OrByte attendance by WhatsApp:',
  '• ABSENT: 006, 012  (or PRESENT: …) for the class that has started most recently today',
  '• ABSENT: NONE  when everyone is present',
  '• CLASSES  lists today’s classes; put a class number first to choose one, e.g. 2 ABSENT: 006',
  '• CONFIRM  saves the last preview; CANCEL discards it',
  'Nothing is saved until you reply CONFIRM.',
].join('\n');

/** Current local time as HH:MM in the institution's timezone. */
const localTime = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());

/**
 * WhatsApp commands from faculty (D8: all parsing and authorization live here, never in n8n).
 * Attendance goes through the same preview → confirm path as the web app, so every rule and audit entry applies.
 */
@Injectable()
export class WhatsappService {
  private readonly log = new Logger('WhatsApp');

  constructor(
    private readonly academic: AcademicService,
    private readonly attendance: AttendanceService,
  ) {}

  async inbound(body: Inbound, idempotencyKey?: string) {
    const msg = body.event.messages[0]!;
    const providerMessageId = idempotencyKey || body.providerMessageId;
    const sender = msg.from.replace(/\D/g, '');
    const faculty = sender ? await prisma.facultyProfile.findUnique({ where: { phone: sender }, include: { user: true } }) : null;
    const text = msg.type === 'text' ? (msg.text?.body ?? '').trim() : null;

    // Claim the message id first; a redelivery or retry gets the stored reply instead of a second preview or commit.
    try {
      await prisma.whatsappMessage.create({ data: { providerMessageId, sender, facultyProfileId: faculty?.id, body: text } });
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e;
      const seen = await prisma.whatsappMessage.findUniqueOrThrow({ where: { providerMessageId } });
      return { reply: seen.reply ? { text: seen.reply } : null };
    }

    let reply: string | null;
    // Unknown numbers get no answer, so the bot does not confirm to strangers that it exists.
    if (!faculty || !faculty.active || faculty.user.role !== 'FACULTY') reply = null;
    else if (text === null) reply = 'Only text messages are supported. Send HELP for the commands.';
    else {
      const session = { user: { id: faculty.userId, institutionId: faculty.institutionId, role: faculty.user.role } } as unknown as AuthSession;
      try {
        reply = await this.command(session, text, providerMessageId);
      } catch (e) {
        if (!(e instanceof HttpException)) this.log.error(`message ${providerMessageId} failed`, e instanceof Error ? e.stack : String(e));
        reply = `${e instanceof HttpException ? e.message : 'Something went wrong.'} Nothing was saved.`;
      }
    }
    await prisma.whatsappMessage.update({ where: { providerMessageId }, data: { reply, repliedAt: reply ? new Date() : null } });
    return { reply: reply ? { text: reply } : null };
  }

  private async command(session: AuthSession, text: string, messageId: string): Promise<string> {
    const word = text.toUpperCase();
    if (word === 'HELP' || word === 'HI' || word === 'HELLO') return HELP;
    if (word === 'CLASSES') return this.classList(session);
    if (word === 'CONFIRM' || word === 'YES') return this.confirm(session, messageId);
    if (word === 'CANCEL') {
      const c = await this.academic.ctx(session);
      const { count } = await prisma.attendanceSubmission.updateMany({ where: { facultyProfileId: c.facultyId, status: 'PREVIEWED' }, data: { status: 'SUPERSEDED' } });
      return count ? 'Preview discarded. Nothing was saved.' : 'There was no preview to discard.';
    }
    const m = text.match(/^(\d{1,2})\s+([\s\S]+)$/);
    if (/^(ABSENT|PRESENT)\b/i.test(m?.[2] ?? text)) return this.preview(session, m ? m[2]! : text, m ? Number(m[1]) : null);
    return `I did not understand that.\n\n${HELP}`;
  }

  private async today(session: AuthSession) {
    const c = await this.academic.ctx(session);
    const date = localDate(c.timezone);
    const classes = (await this.academic.timetableFor(c, { from: date, to: date })).filter((x) => x.status !== 'CANCELLED');
    return { c, date, classes };
  }

  private async classList(session: AuthSession) {
    const { classes } = await this.today(session);
    if (!classes.length) return 'You have no classes today.';
    return ['Today’s classes:', ...classes.map((x, i) => `${i + 1}. ${x.startTime} ${x.subject.code} ${x.group.name}${x.attendanceTaken ? ' (attendance taken)' : ''}`)].join('\n');
  }

  private async preview(session: AuthSession, text: string, number: number | null) {
    const { c, date, classes } = await this.today(session);
    let target;
    if (number !== null) {
      target = classes[number - 1];
      if (!target) return `There is no class ${number} today. Send CLASSES to see the list.`;
    } else {
      // The class that started most recently and still needs attendance; never one that has not started.
      const now = localTime(c.timezone);
      target = classes.filter((x) => !x.attendanceTaken && x.startTime <= now).at(-1);
      if (!target) return `No class that has started today still needs attendance.\n${await this.classList(session)}\nPut the class number first, e.g. 1 ABSENT: 006`;
    }
    if (target.attendanceTaken) return `Attendance for ${target.subject.code} ${target.group.name} at ${target.startTime} is already saved. Correct it in the web app.`;
    const sessionId = target.sessionId ?? (await this.academic.createSession(session, { allocationId: target.allocationId, date, startTime: target.startTime })).id;
    const p = await this.attendance.preview(session, sessionId, { text });
    const label = `${target.subject.code} ${target.group.name}, ${date} ${target.startTime}`;
    if (!p.previewId) {
      const problems = [
        ...p.errors,
        ...p.invalidTokens.map((t) => `“${t}” is not a USN`),
        ...p.unmatchedSuffixes.map((t) => `${t} is not in this class`),
        ...p.ambiguousSuffixes.map((t) => `${t} matches more than one student; use the full USN`),
        ...p.duplicateSuffixes.map((t) => `${t} is listed twice`),
      ];
      return [`Not saved. ${label}:`, ...problems.map((x) => `• ${x}`), 'Fix the list and send it again.'].join('\n');
    }
    // USNs only, no names: the reply leaves the platform through WhatsApp (data minimisation).
    const absent = p.students.filter((s) => s.status === 'ABSENT').map((s) => s.usn);
    return [
      `Preview for ${label}`,
      `${p.summary.total} students: ${p.summary.present} present, ${p.summary.absent} absent.`,
      absent.length ? `Absent: ${absent.join(', ')}` : 'Everyone is present.',
      'Reply CONFIRM to save, or CANCEL.',
    ].join('\n');
  }

  private async confirm(session: AuthSession, messageId: string) {
    const c = await this.academic.ctx(session);
    const pending = await prisma.attendanceSubmission.findFirst({ where: { facultyProfileId: c.facultyId, status: 'PREVIEWED' }, orderBy: { createdAt: 'desc' } });
    if (!pending) return 'There is no preview to confirm. Send ABSENT: … first.';
    const saved = await this.attendance.confirm(session, pending.classSessionId, { previewId: pending.id, idempotencyKey: `wa:${messageId}`, confirmation: true });
    return `Saved: ${saved.summary.present} present, ${saved.summary.absent} absent. You can correct it in the web app until the correction window closes.`;
  }
}

@Controller('internal/whatsapp')
@AllowAnonymous() // no user session: n8n authenticates with the service token; the sender's phone maps to the faculty
@UseGuards(ServiceTokenGuard)
export class WhatsappController {
  constructor(private readonly whatsapp: WhatsappService) {}

  @Post('inbound')
  @HttpCode(200)
  inbound(@Body(new ZodPipe(inboundSchema)) body: Inbound, @Headers('idempotency-key') key?: string) {
    return this.whatsapp.inbound(body, key?.slice(0, 200));
  }
}

@Module({ imports: [AcademicModule, AttendanceModule], controllers: [WhatsappController], providers: [WhatsappService] })
export class WhatsappModule {}
