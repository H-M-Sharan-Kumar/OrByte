import { BookOpenCheck, CalendarCheck, ClipboardList, Users } from "lucide-react";
import Link from "next/link";
import { Badge, Card, Empty, PageHeader, Stat, td, th } from "@/components/ui";
import { attendanceStats, listSessions } from "@/server/attendance";
import { formatDate, today } from "@/server/core";
import { daySchedule } from "@/server/timetable";
import { StatusPill, subjectColor } from "@/components/status";
import { getSetup } from "@/server/setup";
import { ACTION_LABEL, SOURCE_LABEL } from "@/lib/labels";
import { dashboard } from "@/server/students";

export const metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const [{ counts, recent }, setup, sessions, schedule] = await Promise.all([dashboard(), getSetup(), listSessions({ limit: 8 }), daySchedule(today())]);
  const STATE: Record<string, [string, "ok" | "warn" | "info" | "neutral"]> = {
    conducted: ["Recorded", "ok"], cancelled: ["Cancelled", "warn"], rescheduled: ["Rescheduled", "warn"], holiday: ["Holiday", "info"], scheduled: ["Not recorded", "neutral"], upcoming: ["Upcoming", "neutral"],
  };
  const bySection = await Promise.all(setup.sections.map(async (s) => {
    const stats = await attendanceStats({ sectionId: s.id });
    const present = stats.reduce((a, r) => a + r.present, 0);
    const marked = stats.reduce((a, r) => a + r.present + r.absent, 0);
    return { name: s.name, percent: marked ? Math.round((present / marked) * 1000) / 10 : null };
  }));
  const charted = bySection.filter((s) => s.percent !== null);
  const top = charted.reduce<(typeof charted)[number] | null>((a, b) => (!a || b.percent! > a.percent! ? b : a), null);

  return (
    <>
      <PageHeader title="Dashboard" description={setup.year ? `Academic year ${setup.year.label}` : "No academic year set up yet"}
        actions={<Link href="/attendance" className="inline-flex h-9 items-center rounded-lg bg-ink px-3.5 text-[13px] font-medium text-white hover:bg-ink-2">Mark attendance</Link>} />

      {!setup.year && (
        <Card><Empty title="Start with your academic setup" action={<Link className="text-link" href="/setup">Open Academic Setup</Link>}>
          Add the academic year, your sections, subjects and student lists. Nothing else can be recorded until that exists.
        </Empty></Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Active students" value={counts.students} icon={<Users />} />
        <Stat label="Classes recorded" value={counts.sessions} icon={<CalendarCheck />} />
        <Stat label="Assessments" value={counts.assessments} icon={<ClipboardList />} />
        <Stat label="Marks entered" value={counts.marks} icon={<BookOpenCheck />} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Attendance by section" action={<span className="text-xs text-muted">Present ÷ marked, all subjects</span>}>
            {charted.length === 0 ? (
              <Empty title="No attendance recorded yet">Section percentages appear after the first class is saved.</Empty>
            ) : (
              <div className="flex h-56 items-end gap-6 border-b border-line px-2" role="img" aria-label={charted.map((s) => `Section ${s.name}: ${s.percent}%`).join(", ")}>
                {charted.map((s) => (
                  <div key={s.name} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                    <span className={`num rounded-md px-2 py-0.5 text-xs font-semibold ${s === top ? "bg-ink text-white" : "text-muted"}`}>{s.percent}%</span>
                    <div className={`w-full max-w-16 rounded-t-lg ${s === top ? "bg-ink" : "bg-[#dce3ea]"}`} style={{ height: `${Math.max(4, s.percent!)}%` }} />
                    <span className="pb-2 text-xs font-medium">{s.name}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={`Today's timetable · ${formatDate(schedule.date)}`} pad={false} action={<Link className="text-[13px] text-link" href="/timetable">Week view</Link>}>
            {!schedule.hasTimetable ? <Empty title="No timetable published">Import the section timetables from the Timetable page.</Empty>
              : schedule.periods.length === 0 ? <Empty title="No classes scheduled today" /> : (
              <ul className="divide-y divide-line">
                {schedule.periods.map((p) => (
                  <li key={p.entryId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-[13px]">
                    <span className="h-5 w-1 rounded-full" style={{ background: p.kind === "class" ? subjectColor(p.options[0]?.subjectCode) : "#cbd5e1" }} aria-hidden />
                    <span className="num w-24 text-muted">{p.start}–{p.end}</span>
                    <span className="w-12 text-muted">Sec {p.sectionName}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{p.kind === "lab_rotation" ? "Lab rotation" : p.label}</span>
                    {p.options.length === 0 ? <span className="text-xs text-muted">No attendance</span>
                      : <StatusPill state={p.options.some((o) => o.state === "scheduled") ? "scheduled" : p.options[0].state} />}
                    {p.options.some((o) => o.sectionSubjectId && o.state === "scheduled") && (
                      <Link className="text-link" href={`/attendance?${new URLSearchParams({ ss: p.options.find((o) => o.state === "scheduled")!.sectionSubjectId!, date: schedule.date, entry: p.entryId })}`}>Record</Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Recent classes" pad={false} action={<Link className="text-[13px] text-link" href="/attendance">View all</Link>}>
            {sessions.length === 0 ? <Empty title="No classes recorded yet" /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead><tr><th className={th}>Date</th><th className={th}>Section</th><th className={th}>Subject</th><th className={`${th} text-right`}>Present</th><th className={`${th} text-right`}>Absent</th><th className={`${th} text-right`}>Unmarked</th><th className={th}>Source</th></tr></thead>
                  <tbody>
                    {sessions.map((s) => (
                      <tr key={s.id}>
                        <td className={`${td} num whitespace-nowrap`}>{formatDate(s.date)}{s.slot && <span className="text-muted"> · {s.slot}</span>}</td>
                        <td className={td}>{s.sectionName}</td>
                        <td className={td}>{s.subjectCode}</td>
                        {s.status !== "conducted" ? <td className={td} colSpan={3}><Badge tone="warn">{s.status === "rescheduled" ? "Rescheduled" : "Cancelled"}</Badge></td> : <>
                          <td className={`${td} num text-right`}>{s.present}</td>
                          <td className={`${td} num text-right ${s.absent ? "text-bad" : ""}`}>{s.absent}</td>
                          <td className={`${td} num text-right text-muted`}>{s.unmarked}</td>
                        </>}
                        <td className={td}><Badge>{SOURCE_LABEL[s.source] ?? s.source}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <Card title="Recent activity" pad={false}>
          {recent.length === 0 ? <Empty title="Nothing yet" /> : (
            <ul className="divide-y divide-line">
              {recent.map((e) => (
                <li key={e.id} className="px-5 py-3">
                  <p className="text-[13px] font-medium">{ACTION_LABEL[e.action] ?? e.action}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {e.studentUsn ? `${e.studentUsn} ${e.studentName} · ` : ""}{SOURCE_LABEL[e.source] ?? e.source} · {e.createdAt.toLocaleString("en-IN", { timeZone: process.env.APP_TIMEZONE || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
