import { Body, Controller, ForbiddenException, Get, Injectable, Module, Patch } from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import { z } from 'zod';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { prisma, tenant } from '../prisma/client.js';

const updateMeSchema = z
  .object({
    phone: z.string().trim().regex(/^\+?[0-9 ]{7,20}$/, 'Enter a valid phone number').optional(),
    designation: z.string().trim().min(2).max(80).optional(),
    confirmProfile: z.literal(true).optional(), // first-login verification (PRD §6.7)
  })
  .strict();
type UpdateMe = z.infer<typeof updateMeSchema>;

const profileSelect = {
  id: true, employeeCode: true, designation: true, phone: true, profileVerifiedAt: true,
  department: { select: { id: true, name: true, code: true } },
  user: { select: { id: true, name: true, email: true, image: true, institution: { select: { id: true, name: true, code: true, timezone: true } } } },
} as const;

@Injectable()
export class FacultyService {
  /**
   * Resolves the faculty context from the session. Scope is always the session's institution:
   * client-supplied institution ids are never trusted (API_SPEC §1).
   */
  async me(session: AuthSession) {
    const user = session.user as AuthSession['user'] & { institutionId: string; role: string };
    if (user.role !== 'FACULTY') throw new ForbiddenException('This account cannot use the faculty workspace.');
    const profile = await prisma.facultyProfile.findFirst({
      where: { userId: user.id, institutionId: user.institutionId, active: true },
      select: profileSelect,
    });
    if (!profile) throw new ForbiddenException('No active faculty profile for this account.');
    // From here on, this request's queries only see rows of the faculty member's institution (RLS).
    const store = tenant.getStore();
    if (store) store.institutionId = user.institutionId;
    return profile;
  }

  async updateMe(session: AuthSession, input: UpdateMe) {
    const current = await this.me(session);
    return prisma.facultyProfile.update({
      where: { id: current.id },
      data: {
        phone: input.phone,
        designation: input.designation,
        profileVerifiedAt: input.confirmProfile ? (current.profileVerifiedAt ?? new Date()) : undefined,
      },
      select: profileSelect,
    });
  }
}

@Controller('faculty')
export class FacultyController {
  constructor(private readonly faculty: FacultyService) {}

  @Get('me')
  me(@Session() session: AuthSession) {
    return this.faculty.me(session);
  }

  @Patch('me')
  updateMe(@Session() session: AuthSession, @Body(new ZodPipe(updateMeSchema)) body: UpdateMe) {
    return this.faculty.updateMe(session, body);
  }
}

@Module({ controllers: [FacultyController], providers: [FacultyService], exports: [FacultyService] })
export class FacultyModule {}
