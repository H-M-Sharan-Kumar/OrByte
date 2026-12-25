import { AppIcon } from "@/components/app-icons";
import { ExcelIcon, SourceLabel } from "@/components/brand";
import { ArrowRight, BookOpenCheck, CalendarCheck, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { Badge, Card, Delta, Empty, PageHeader, Stat, buttonClass, td, th } from "@/components/ui";
import { attendanceStats, listSessions } from "@/server/attendance";
import { formatDate, today } from "@/server/core";
import { daySchedule } from "@/server/timetable";
import { StatusPill, subjectColor } from "@/components/status";
import { getSetup } from "@/server/setup";
import { ACTION_LABEL } from "@/lib/labels";
import { dashboard, dashboardTrend } from "@/server/students";

export const metadata = { title: "Dashboard" };

const short = (label: string) => { const w = label.split(/[\s/&-]+/).filter(Boolean); return (w.length > 1 ? w.map((x) => x[0]).join("") : label).slice(0, 3).toUpperCase(); };
const rate = (present: number, marked: number) => (marked ? Math.round((present / marked) * 1000) / 10 : null);
const SOURCE_COLOR: Record<string, string> = { website: "#3b5bfd", website_image: "#7c5cff", whatsapp_text: "#22b07d", whatsapp_image: "#e0559b" };

export default async function Dashboard() {
  const date = today();
  const [{ counts, recent }, setup, sessions, schedule, trend] = await Promise.all([dashboard(), getSetup(), listSessions({ limit: 8 }), daySchedule(date), dashboardTrend(date)]);
  const bySection = await Promise.all(setup.sections.map(async (s) => {
    const stats = await attendanceStats({ sectionId: s.id });
    const present = stats.reduce((a, r) => a + r.present, 0);
    const marked = stats.reduce((a, r) => a + r.present + r.absent, 0);
    return { name: s.name, present, marked, percent: rate(present, marked) };
  }));
  const charted = bySection.filter((s) => s.percent !== null);
  const top = charted.reduce<(typeof charted)[number] | null>((a, b) => (!a || b.percent! > a.percent! ? b : a), null);
  const totalPresent = bySection.reduce((a, s) => a + s.present, 0);
  const totalMarked = bySection.reduce((a, s) => a + s.marked, 0);
  const overallRate = rate(totalPresent, totalMarked);

  const days = trend.days;
  const sum = (from: number, to: number, k: "present" | "marked" | "classes") => days.slice(from, to).reduce((a, d) => a + d[k], 0);
  const thisWeek = { present: sum(7, 14, "present"), marked: sum(7, 14, "marked"), classes: sum(7, 14, "classes") };
  const lastWeekRate = rate(sum(0, 7, "present"), sum(0, 7, "marked"));
  const thisWeekRate = rate(thisWeek.present, thisWeek.marked);
  const weekDelta = thisWeekRate !== null && lastWeekRate !== null ? Math.round((thisWeekRate - lastWeekRate) * 10) / 10 : null;
  const rateSpark = days.filter((d) => d.marked > 0).map((d) => rate(d.present, d.marked)!);

  const sourceTotal = trend.sources.reduce((a, s) => a + s.n, 0);
  const periods = schedule.hasTimetable ? schedule.periods.filter((p) => p.options.length > 0) : [];
  const recorded = periods.filter((p) => p.options.every((o) => o.state !== "scheduled")).length;

  return (
    <>
      <PageHeader title="Dashboard" icon={<AppIcon name="dashboard" size="lg" />} description={setup.year ? `Academic year ${setup.year.label} · ${formatDate(date)}` : "No academic year set up yet"}
        actions={<Link href="/reports" className={buttonClass("secondary")}><ExcelIcon />Excel report</Link>} />

      {!setup.year && (
        <Card><Empty title="Start with your academic setup" action={<Link className={buttonClass("primary")} href="/setup">Open Academic Setup</Link>}>
          Add the academic year, your sections, subjects and student lists. Nothing else can be recorded until that exists.
        </Empty></Card>
      )}

      {schedule.hasTimetable && (
        <section className="glass flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[20px] px-5 py-4" aria-label="Today's summary">
          <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-[#eef1ff] to-[#fbeef5] text-brand" aria-hidden><Sparkles className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-[15px] font-semibold">Today&apos;s summary
              <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn"><span className="size-1.5 animate-pulse rounded-full bg-warn" aria-hidden />Live</span>
            </p>
            <p className="mt-0.5 text-[13px] text-muted">
              {periods.length === 0 ? "No classes with attendance are on the timetable today."
                : `${periods.length} class${periods.length === 1 ? "" : "es"} on the timetable today · ${recorded} recorded · ${periods.length - recorded} still to record.`}
            </p>
          </div>
          <Link href="/timetable" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline">Open timetable<ArrowRight className="size-3.5" aria-hidden /></Link>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Attendance rate" value={overallRate === null ? "—" : `${overallRate}%`} delta={<Delta value={weekDelta} suffix=" pts" />}
          hint={totalMarked ? <><span className="font-medium text-ok">{totalPresent.toLocaleString("en-IN")}</span> of {totalMarked.toLocaleString("en-IN")} marks present</> : "No attendance yet"}
          spark={rateSpark} color="#22b07d" />
        <Stat label="Classes recorded" value={counts.sessions.toLocaleString("en-IN")} icon={<CalendarCheck />}
          hint={`${thisWeek.classes} in the last 7 days`} spark={days.map((d) => d.classes)} color="#3b5bfd" />
        <Stat label="Active students" value={counts.students.toLocaleString("en-IN")} icon={<Users />} hint={`${setup.sections.length} section${setup.sections.length === 1 ? "" : "s"}`} />
        <Stat label="Marks entered" value={counts.marks.toLocaleString("en-IN")} icon={<BookOpenCheck />}
          hint={`${counts.assessments} assessment${counts.assessments === 1 ? "" : "s"}`} spark={days.map((d) => d.marks)} color="#e0559b" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[13px] font-medium text-ink-2">Attendance by section</p>
              <p className="num mt-1 flex items-baseline gap-2 text-[34px] font-medium leading-none tracking-tight">
                {overallRate === null ? "—" : <span>{Math.floor(overallRate)}<span className="text-muted/60">.{overallRate.toFixed(1).split(".")[1]}%</span></span>}
                <Delta value={weekDelta} suffix=" pts" />
                <span className="text-[13px] font-normal text-muted">overall, all subjects</span>
              </p>
            </div>
            <Link href="/attendance" className={buttonClass("secondary")}>Details</Link>
          </div>
          {charted.length === 0 ? (
            <Empty title="No attendance recorded yet">Section percentages appear after the first class is saved.</Empty>
          ) : (
            <div className="relative mt-6 flex gap-3">
              <div className="num flex h-64 flex-col justify-between pb-0 pt-12 text-right text-[11px] text-muted" aria-hidden>
                {[100, 75, 50, 25, 0].map((t) => <span key={t} className="-translate-y-1/2 leading-none">{t}%</span>)}
              </div>
              <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${charted.length}, minmax(0, 1fr))` }}
                role="img" aria-label={charted.map((s) => `Section ${s.name}: ${s.percent}%`).join(", ")}>
                {charted.map((s) => (
                  <div key={s.name} className="flex h-64 flex-col border-l border-line/80 first:border-l-0">
                    <div className="h-12 px-3">
                      <p className="truncate text-[11px] text-muted">Section {s.name}</p>
                      <p className="num text-[15px] font-semibold">{s.percent}%</p>
                    </div>
                    <div className="relative flex-1 bg-[linear-gradient(to_bottom,transparent_calc(25%-1px),var(--color-line)_25%,transparent_calc(25%+1px),transparent_calc(50%-1px),var(--color-line)_50%,transparent_calc(50%+1px),transparent_calc(75%-1px),var(--color-line)_75%,transparent_calc(75%+1px))]">
                      <div className={`absolute inset-x-2 bottom-0 rounded-t-lg ${s === top ? "bg-gradient-to-b from-[#5b7cff] to-[#2340d8]" : "hatch bg-gradient-to-b from-[#7d95ff] to-[#3b5bfd]"}`}
                        style={{ height: `${Math.max(3, s.percent!)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card title="Today's classes" pad={false} action={<Link className={buttonClass("secondary")} href="/timetable">See all</Link>}>
          {!schedule.hasTimetable ? <Empty title="No timetable published">Import the section timetables from the Timetable page.</Empty>
            : schedule.periods.length === 0 ? <Empty title="No classes scheduled today" /> : (
            <ul className="flex max-h-[23rem] flex-col gap-1 overflow-y-auto px-3 pb-2 pt-2">
              {schedule.periods.map((p) => {
                const code = p.kind === "class" ? p.options[0]?.subjectCode : null;
                const c = subjectColor(code);
                const todo = p.options.find((o) => o.sectionSubjectId && o.state === "scheduled");
                return (
                  <li key={p.entryId} className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-white/70">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full text-[11px] font-semibold" style={{ background: `${c}1f`, color: c }} aria-hidden>
                      {p.kind === "lab_rotation" ? "LAB" : code ? short(p.label) : "—"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold">{p.kind === "lab_rotation" ? "Lab rotation" : p.label}</p>
                      <p className="num text-xs text-muted">Section {p.sectionName} · {p.start}–{p.end}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      {p.options.length === 0 ? <span className="text-xs text-muted">No attendance</span>
                        : <StatusPill state={p.options.some((o) => o.state === "scheduled") ? "scheduled" : p.options[0].state} />}
                      {todo && <Link className="text-xs font-medium text-brand hover:underline" href={`/attendance?${new URLSearchParams({ ss: todo.sectionSubjectId!, date: schedule.date, entry: p.entryId })}`}>Record</Link>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-[1fr_1fr_1.1fr]">
        <Card>
          <p className="text-[13px] font-medium text-ink-2">Classes recorded via</p>
          <p className="num mt-1 text-[34px] font-medium leading-none tracking-tight">{sourceTotal.toLocaleString("en-IN")}</p>
          {sourceTotal === 0 ? <p className="mt-4 text-[13px] text-muted">Nothing recorded yet.</p> : (
            <ul className="mt-5 flex flex-col gap-4">
              {trend.sources.sort((a, b) => b.n - a.n).map((s) => {
                const share = Math.round((s.n / sourceTotal) * 100);
                const col = SOURCE_COLOR[s.source] ?? "#94a3b8";
                return (
                  <li key={s.source}>
                    <div className="flex justify-between text-[13px]"><span className="text-ink-2"><SourceLabel source={s.source} /></span><span className="num text-muted">{s.n} · {share}%</span></div>
                    <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-side">
                      <div className="hatch h-full rounded-full" style={{ width: `${Math.max(3, share)}%`, backgroundColor: col }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Recent activity" pad={false}>
          {recent.length === 0 ? <Empty title="Nothing yet" /> : (
            <ul className="flex flex-col px-5 pb-3 pt-2">
              {recent.slice(0, 6).map((e) => (
                <li key={e.id} className="flex gap-3 border-b border-line/60 py-2.5 last:border-0">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: SOURCE_COLOR[e.source] ?? "#94a3b8" }} aria-hidden />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{ACTION_LABEL[e.action] ?? e.action}</p>
                    <p className="truncate text-xs text-muted">
                      {e.studentUsn ? `${e.studentUsn} · ` : ""}<SourceLabel source={e.source} /> · {e.createdAt.toLocaleString("en-IN", { timeZone: process.env.APP_TIMEZONE || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <section className="relative overflow-hidden rounded-[20px] bg-[radial-gradient(120%_120%_at_0%_0%,#2a3cb8_0%,#3b2f8f_45%,#7b4fd6_100%)] p-5 text-white shadow-[0_16px_40px_-18px_rgb(59_47_143/0.8)]">
          <div className="pointer-events-none absolute -right-16 -top-16 size-56 rounded-full bg-[#9b7bff]/40 blur-3xl" aria-hidden />
          <div className="relative grid grid-cols-2 gap-3">
            {[["Present", thisWeek.present], ["Absent", thisWeek.marked - thisWeek.present]].map(([label, n]) => (
              <div key={label} className="rounded-2xl border border-white/20 bg-white/10 p-3 backdrop-blur">
                <p className="num text-[24px] font-medium leading-none">{Number(n).toLocaleString("en-IN")}</p>
                <p className="mt-1.5 text-xs text-white/70">{label} marks · 7 days</p>
              </div>
            ))}
          </div>
          <p className="relative mt-5 text-[20px] font-medium leading-snug tracking-tight">
            {thisWeekRate === null ? "No attendance recorded in the last 7 days."
              : weekDelta === null ? `Attendance is ${thisWeekRate}% over the last 7 days.`
              : `Attendance ${weekDelta >= 0 ? "rose" : "fell"} by ${Math.abs(weekDelta)} points compared to the week before.`}
          </p>
          <p className="relative mt-2 text-[13px] text-white/70">
            {thisWeekRate === null ? "Record a class to see weekly trends here." : `${thisWeekRate}% present across ${thisWeek.classes} class${thisWeek.classes === 1 ? "" : "es"} this week${lastWeekRate !== null ? `, against ${lastWeekRate}% the week before` : ""}.`}
          </p>
          <Link href="/reports" className="relative mt-5 inline-flex h-9 items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 text-[13px] font-medium backdrop-blur hover:bg-white/20">
            Build a report<ArrowRight className="size-4" aria-hidden />
          </Link>
        </section>
      </div>

      <Card title="Recent classes" pad={false} action={<Link className={buttonClass("secondary")} href="/attendance">View all</Link>}>
        {sessions.length === 0 ? <Empty title="No classes recorded yet" /> : (
          <div className="overflow-x-auto px-1">
            <table className="w-full text-[13px]">
              <thead><tr><th className={th}>Date</th><th className={th}>Section</th><th className={th}>Subject</th><th className={`${th} text-right`}>Present</th><th className={`${th} text-right`}>Absent</th><th className={`${th} text-right`}>Unmarked</th><th className={th}>Source</th><th className={th}>Status</th></tr></thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-white/60">
                    <td className={`${td} num whitespace-nowrap`}>{formatDate(s.date)}{s.slot && <span className="block text-xs text-muted">{s.slot}</span>}</td>
                    <td className={td}>{s.sectionName}</td>
                    <td className={td}><span className="inline-flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: subjectColor(s.subjectCode) }} aria-hidden />{s.subjectCode}</span></td>
                    <td className={`${td} num text-right`}>{s.status === "conducted" ? s.present : "—"}</td>
                    <td className={`${td} num text-right ${s.status === "conducted" && s.absent ? "text-bad" : ""}`}>{s.status === "conducted" ? s.absent : "—"}</td>
                    <td className={`${td} num text-right text-muted`}>{s.status === "conducted" ? s.unmarked : "—"}</td>
                    <td className={td}><Badge><SourceLabel source={s.source} /></Badge></td>
                    <td className={td}><StatusPill state={s.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
