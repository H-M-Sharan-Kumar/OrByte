import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { AllowAnonymous, AuthModule } from '@thallesp/nestjs-better-auth';
import { auth } from './auth/auth.js';
import { AcademicModule } from './academic/academic.module.js';
import { StudioModule } from './ai/studio.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { WhatsappModule } from './integrations/whatsapp.module.js';
import { MarksModule } from './marks/marks.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SyllabusModule } from './syllabus/syllabus.module.js';
import { FacultyModule } from './faculty/faculty.module.js';
import { prisma } from './prisma/client.js';

@Controller()
@AllowAnonymous()
export class HealthController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException('Database is not reachable.');
    }
    return { status: 'ready', checks: { database: 'ok' } };
  }
}

// AuthModule registers its guard globally: every route requires a session unless marked @AllowAnonymous().
@Module({
  imports: [AuthModule.forRoot({ auth }), FacultyModule, AcademicModule, AttendanceModule, MarksModule, SyllabusModule, ReportsModule, IntegrationsModule, WhatsappModule, StudioModule],
  controllers: [HealthController],
})
export class AppModule {}
