import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch,
} from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import { z } from 'zod';
import { AcademicModule, AcademicService, type Ctx } from '../academic/academic.module.js';
import { isoDate, localDate } from '../academic/schedule.js';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { prisma } from '../prisma/client.js';
import { buildPlan, explain } from './plan.js';

const topicsSchema = z
  .object({
    topics: z.array(z.object({ topicId: z.string().uuid(), coverage: z.enum(['COMPLETED', 'PARTIAL']) }).strict()).max(30),
  })
  .strict();

const syllabusInclude = { units: { orderBy: { number: 'asc' }, include: { topics: { orderBy: { position: 'asc' } } } } } as const;

@Injectable()
export class SyllabusService {
  constructor(private readonly academic: AcademicService) {}

  private async myAllocation(c: Ctx, id: string) {
    const a = await prisma.subjectAllocation.findFirst({
      where: { id, institutionId: c.institutionId, facultyProfileId: c.facultyId, active: true, term: { isCurrent: true } },
      include: { subject: { select: { id: true, code: true, name: true } }, teachingGroup: { select: { name: true } }, term: true },
    });
    if (!a) throw new NotFoundException('Subject allocation not found.');
    return a;
  }

  private myAllocations(c: Ctx) {
    return prisma.subjectAllocation.findMany({
      where: { institutionId: c.institutionId, facultyProfileId: c.facultyId, active: true, term: { isCurrent: true } },
      include: { subject: { select: { id: true, code: true, name: true } }, teachingGroup: { select: { name: true } }, term: true },
      orderBy: [{ subject: { code: 'asc' } }, { teachingGroup: { name: 'asc' } }],
    });
  }

  /** Approved syllabi of subjects the faculty member teaches this term. */
  async list(session: AuthSession) {
    const c = await this.academic.ctx(session);
    const subjectIds = [...new Set((await this.myAllocations(c)).map((a) => a.subjectId))];
    const syllabi = await prisma.syllabus.findMany({
      where: { institutionId: c.institutionId, subjectId: { in: subjectIds } },
      include: { subject: { select: { code: true, name: true } }, ...syllabusInclude },
      orderBy: { subject: { code: 'asc' } },
    });
    return syllabi.map((s) => ({
      id: s.id, subject: s.subject, approvedAt: s.approvedAt, units: s.units.length,
      topics: s.units.reduce((n, u) => n + u.topics.length, 0),
      hours: s.units.reduce((n, u) => n + u.topics.reduce((m, t) => m + Number(t.hours), 0), 0),
    }));
  }

  async get(session: AuthSession, id: string) {
    const c = await this.academic.ctx(session);
    const subjectIds = (await this.myAllocations(c)).map((a) => a.subjectId);
    const s = await prisma.syllabus.findFirst({
      where: { id, institutionId: c.institutionId, subjectId: { in: subjectIds } },
      include: { subject: { select: { code: true, name: true } }, ...syllabusInclude },
    });
    if (!s) throw new NotFoundException('Syllabus not found.');
    return {
      id: s.id, subject: s.subject, approvedAt: s.approvedAt,
      units: s.units.map((u) => ({ id: u.id, number: u.number, title: u.title, topics: u.topics.map((t) => ({ id: t.id, title: t.title, hours: Number(t.hours) })) })),
    };
  }

  /**
   * Teaching plan of one allocation: the approved syllabus laid onto its class hours, with what was actually taught.
   * The plan is computed, not stored, so cancelled or extra sessions reschedule the remaining topics automatically.
   */
  async plan(session: AuthSession, allocationId: string) {
    const c = await this.academic.ctx(session);
    return this.planFor(c, await this.myAllocation(c, allocationId));
  }

  private async planFor(c: Ctx, a: Awaited<ReturnType<SyllabusService['myAllocation']>>) {
    const [syllabus, covered, classes] = await Promise.all([
      prisma.syllabus.findUnique({ where: { subjectId: a.subjectId }, include: syllabusInclude }),
      prisma.sessionTopic.findMany({ where: { classSession: { allocationId: a.id, status: { not: 'CANCELLED' } } }, include: { classSession: { select: { date: true } } } }),
      this.academic.timetableFor(c, { from: isoDate(a.term.startDate), to: isoDate(a.term.endDate) }),
    ]);
    // A topic counts as completed once any session marked it completed; otherwise partial if any session touched it.
    const coverage = new Map<string, { coverage: 'COMPLETED' | 'PARTIAL'; lastTaught: string }>();
    for (const t of covered) {
      const prev = coverage.get(t.topicId);
      const date = isoDate(t.classSession.date);
      coverage.set(t.topicId, {
        coverage: prev?.coverage === 'COMPLETED' || t.coverage === 'COMPLETED' ? 'COMPLETED' : 'PARTIAL',
        lastTaught: prev && prev.lastTaught > date ? prev.lastTaught : date,
      });
    }
    const topics = (syllabus?.units ?? []).flatMap((u) => u.topics.map((t) => ({ ...t, unit: u })));
    const sessions = classes.filter((x) => x.allocationId === a.id && x.status !== 'CANCELLED');
    const p = buildPlan(
      topics.map((t) => ({ id: t.id, hours: Number(t.hours), coverage: coverage.get(t.id)?.coverage ?? null })),
      sessions,
      localDate(c.timezone),
    );
    const planById = new Map(p.topics.map((t) => [t.id, t]));
    return {
      allocation: { id: a.id, subject: a.subject, group: a.teachingGroup.name, term: a.term.name },
      syllabusId: syllabus?.id ?? null,
      summary: p.summary,
      explanation: syllabus ? explain(p.summary) : 'No approved syllabus has been loaded for this subject yet.',
      units: (syllabus?.units ?? []).map((u) => ({
        id: u.id, number: u.number, title: u.title,
        topics: u.topics.map((t) => ({
          id: t.id, title: t.title, hours: Number(t.hours),
          coverage: coverage.get(t.id)?.coverage ?? null, lastTaught: coverage.get(t.id)?.lastTaught ?? null,
          plannedDate: planById.get(t.id)?.plannedDate ?? null, forecastDate: planById.get(t.id)?.forecastDate ?? null,
        })),
      })),
    };
  }

  /** Progress of every allocation the faculty member teaches this term. */
  async progress(session: AuthSession) {
    const c = await this.academic.ctx(session);
    const out = [];
    for (const a of await this.myAllocations(c)) {
      const p = await this.planFor(c, a);
      out.push({ allocation: p.allocation, hasSyllabus: !!p.syllabusId, summary: p.summary, explanation: p.explanation });
    }
    return out;
  }

  /** The subject's topics with what this session covered, for the "topics taught" form. */
  async sessionTopics(session: AuthSession, sessionId: string) {
    const c = await this.academic.ctx(session);
    const s = await this.academic.mySession(c, sessionId);
    const plan = await this.planFor(c, await this.myAllocation(c, s.allocationId));
    const mine = await prisma.sessionTopic.findMany({ where: { classSessionId: s.id } });
    return { sessionId: s.id, date: isoDate(s.date), status: s.status, units: plan.units, taught: mine.map((t) => ({ topicId: t.topicId, coverage: t.coverage })) };
  }

  /** Replaces the set of topics recorded for a session. */
  async setSessionTopics(session: AuthSession, sessionId: string, body: z.infer<typeof topicsSchema>) {
    const c = await this.academic.ctx(session);
    const s = await this.academic.mySession(c, sessionId);
    if (s.status === 'CANCELLED') throw new ConflictException('This class was cancelled, so no topics can be recorded for it.');
    if (isoDate(s.date) > localDate(c.timezone)) throw new BadRequestException('Topics can be recorded only for classes that have taken place.');
    const ids = body.topics.map((t) => t.topicId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A topic is listed more than once.');
    const valid = await prisma.syllabusTopic.count({ where: { id: { in: ids }, unit: { syllabus: { subjectId: s.allocation.subjectId, institutionId: c.institutionId } } } });
    if (valid !== ids.length) throw new BadRequestException("Some topics are not part of this subject's syllabus.");

    await prisma.$transaction(async (tx) => {
      const before = await tx.sessionTopic.findMany({ where: { classSessionId: s.id }, select: { topicId: true, coverage: true } });
      await tx.sessionTopic.deleteMany({ where: { classSessionId: s.id } });
      if (body.topics.length) await tx.sessionTopic.createMany({ data: body.topics.map((t) => ({ classSessionId: s.id, topicId: t.topicId, coverage: t.coverage })) });
      await tx.auditLog.create({
        data: {
          institutionId: c.institutionId, actorUserId: session.user.id, action: 'session_topics.updated', entityType: 'class_session', entityId: s.id,
          data: { before, after: body.topics },
        },
      });
    });
    return this.sessionTopics(session, sessionId);
  }
}

@Controller()
export class SyllabusController {
  constructor(private readonly syllabus: SyllabusService) {}

  @Get('syllabus')
  list(@Session() s: AuthSession) {
    return this.syllabus.list(s);
  }

  @Get('syllabus/progress')
  progress(@Session() s: AuthSession) {
    return this.syllabus.progress(s);
  }

  @Get('syllabus/:id')
  get(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.syllabus.get(s, id);
  }

  // The teaching plan is derived per allocation, so its id is the allocation id.
  @Get('teaching-plans')
  plans(@Session() s: AuthSession) {
    return this.syllabus.progress(s);
  }

  @Get('teaching-plans/:allocationId')
  plan(@Session() s: AuthSession, @Param('allocationId', ParseUUIDPipe) id: string) {
    return this.syllabus.plan(s, id);
  }

  @Get('class-sessions/:id/topics')
  sessionTopics(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string) {
    return this.syllabus.sessionTopics(s, id);
  }

  @Patch('class-sessions/:id/topics')
  setSessionTopics(@Session() s: AuthSession, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(topicsSchema)) body: z.infer<typeof topicsSchema>) {
    return this.syllabus.setSessionTopics(s, id, body);
  }
}

@Module({ imports: [AcademicModule], controllers: [SyllabusController], providers: [SyllabusService], exports: [SyllabusService] })
export class SyllabusModule {}
