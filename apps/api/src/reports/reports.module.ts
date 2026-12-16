import { Controller, Get, Module, Query, StreamableFile } from '@nestjs/common';
import { Session } from '@thallesp/nestjs-better-auth';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { AuthSession } from '../auth/auth.js';
import { ZodPipe } from '../common/http.js';
import { MarksModule, MarksService } from '../marks/marks.module.js';
import { SyllabusModule, SyllabusService } from '../syllabus/syllabus.module.js';

// shortcut: reports are small (one class) and stream synchronously; move to POST /reports/jobs + a worker + file storage
// when an institution-wide report (many classes) is needed (PHASE_0_REVIEW C9).
const CATALOG = [
  { id: 'attendance-register', name: 'Attendance register', description: 'Classes × students with present/absent and attendance %.', parameter: 'allocationId', path: '/api/v1/attendance/register/export' },
  { id: 'marks', name: 'Assessment marks', description: 'Marks of every student in one assessment, with absentees.', parameter: 'assessmentId', path: '/api/v1/reports/marks/export' },
  { id: 'syllabus-progress', name: 'Syllabus progress', description: 'Planned and actual teaching of every syllabus topic.', parameter: 'allocationId', path: '/api/v1/reports/syllabus-progress/export' },
] as const;

const allocationQuery = z.object({ allocationId: z.string().uuid() });
const assessmentQuery = z.object({ assessmentId: z.string().uuid() });

async function xlsx(wb: ExcelJS.Workbook, name: string) {
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return new StreamableFile(buffer, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    disposition: `attachment; filename="${name.replace(/[^\w.-]+/g, '_')}.xlsx"`,
  });
}

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly marks: MarksService,
    private readonly syllabus: SyllabusService,
  ) {}

  @Get('catalog')
  catalog() {
    return CATALOG;
  }

  @Get('marks/export')
  async marksExport(@Session() s: AuthSession, @Query(new ZodPipe(assessmentQuery)) q: z.infer<typeof assessmentQuery>) {
    const g = await this.marks.grid(s, q.assessmentId);
    const a = g.assessment;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Marks');
    ws.addRow([`${a.allocation.subject.code} ${a.allocation.subject.name}`, a.allocation.group, a.name]);
    ws.addRow([`Out of ${a.maxMarks}`, a.passMarks === null ? '' : `Pass mark ${a.passMarks}`, a.status === 'SUBMITTED' ? 'Submitted' : 'Draft (not final)']);
    ws.addRow([]);
    ws.addRow(['USN', 'Name', 'Marks', 'Absent']).font = { bold: true };
    // Plain values only, never formulas, so student names cannot inject spreadsheet formulas.
    for (const st of g.students) ws.addRow([st.usn, st.name, st.marks ?? '', st.absent ? 'Absent' : '']);
    ws.getColumn(1).width = 14;
    ws.getColumn(2).width = 28;
    return xlsx(wb, `marks-${a.allocation.subject.code}-${a.allocation.group}-${a.name}`);
  }

  @Get('syllabus-progress/export')
  async syllabusExport(@Session() s: AuthSession, @Query(new ZodPipe(allocationQuery)) q: z.infer<typeof allocationQuery>) {
    const p = await this.syllabus.plan(s, q.allocationId);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Syllabus progress');
    ws.addRow([`${p.allocation.subject.code} ${p.allocation.subject.name}`, p.allocation.group, p.allocation.term]);
    ws.addRow([p.explanation]);
    ws.addRow([]);
    ws.addRow(['Unit', 'Topic', 'Hours', 'Status', 'Last taught', 'Planned by', 'Expected by']).font = { bold: true };
    const label = { COMPLETED: 'Completed', PARTIAL: 'Partly done' } as const;
    for (const u of p.units) {
      for (const t of u.topics) {
        ws.addRow([`${u.number}. ${u.title}`, t.title, t.hours, t.coverage ? label[t.coverage] : 'Not started', t.lastTaught ?? '', t.plannedDate ?? 'Beyond term', t.coverage === 'COMPLETED' ? '' : (t.forecastDate ?? 'Needs extra classes')]);
      }
    }
    ws.getColumn(1).width = 28;
    ws.getColumn(2).width = 48;
    return xlsx(wb, `syllabus-${p.allocation.subject.code}-${p.allocation.group}`);
  }
}

@Module({ imports: [MarksModule, SyllabusModule], controllers: [ReportsController] })
export class ReportsModule {}
