import { listSessions } from "@/server/attendance";
import { today } from "@/server/core";
import { getSetup } from "@/server/setup";
import { visionConfigured } from "@/server/vision";
import { AttendanceWorkspace } from "./workspace";

export const metadata = { title: "Attendance" };

export default async function AttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [setup, sessions] = await Promise.all([getSetup(), listSessions({ limit: 100 })]);
  const classes = setup.sections.flatMap((s) => s.subjects.map((sub) => ({
    id: sub.sectionSubjectId, sectionId: s.id, label: `Section ${s.name} · ${sub.code} ${sub.name}`, students: s.students,
  })));
  return (
    <AttendanceWorkspace classes={classes} today={today()} visionReady={visionConfigured()}
      initial={{ sectionSubjectId: sp.ss, date: sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined, entryId: sp.entry }}
      sessions={sessions.map((s) => ({ ...s, updatedAt: s.updatedAt.toISOString() }))} />
  );
}
