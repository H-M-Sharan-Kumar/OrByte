import { AppIcon } from "@/components/app-icons";
import { SourceLabel } from "@/components/brand";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Badge, Card, Empty, PageHeader, pct, td, th } from "@/components/ui";
import { ACTION_LABEL } from "@/lib/labels";
import { AppError, formatDate } from "@/server/core";
import { categoryLabel, isCategory } from "@/server/marks";
import { studentProfile } from "@/server/students";
import { StudentActions } from "./actions";

export const metadata = { title: "Student record" };

export default async function StudentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const p = await studentProfile(id).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const { student: s, attendance } = p;
  const tz = process.env.APP_TIMEZONE || "Asia/Kolkata";

  return (
    <>
      <div className="text-[13px]"><Link className="text-link" href="/students">← Students</Link></div>
      <PageHeader title={s.name} icon={<AppIcon name="students" size="lg" />} description={`${s.usn} · Section ${s.sectionName} · ${s.yearLabel}${s.active ? "" : " · inactive"}`}
        actions={<StudentActions id={s.id} name={s.name} active={s.active} />} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {([["Overall attendance", pct(attendance.overall.percent)], ["Present", attendance.overall.present], ["Absent", attendance.overall.absent], ["Unmarked classes", attendance.overall.unmarked]] as const).map(([l, v]) => (
          <div key={l} className="rounded-[10px] border border-line p-4"><p className="text-[13px] text-muted">{l}</p><p className="num mt-1 text-2xl font-bold">{v}</p></div>
        ))}
      </div>

      <Card icon="chart" title="Attendance by subject" pad={false}>
        {attendance.subjects.length === 0 ? <Empty title="No classes recorded for this section yet" /> : (
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr><th className={th}>Subject</th><th className={`${th} text-right`}>Conducted</th><th className={`${th} text-right`}>Present</th><th className={`${th} text-right`}>Absent</th><th className={`${th} text-right`}>Unmarked</th><th className={`${th} text-right`}>Percentage</th></tr></thead>
            <tbody>{attendance.subjects.map((r) => (
              <tr key={r.sectionSubjectId}><td className={td}>{r.subjectCode} {r.subjectName}</td>
                <td className={`${td} num text-right`}>{r.conducted}</td><td className={`${td} num text-right`}>{r.present}</td><td className={`${td} num text-right`}>{r.absent}</td>
                <td className={`${td} num text-right text-muted`}>{r.unmarked}</td><td className={`${td} num text-right font-semibold`}>{pct(r.percent)}</td></tr>))}
            </tbody></table></div>
        )}
        <p className="px-5 py-3 text-xs text-muted">Percentage = present ÷ (present + absent). Cancelled classes are excluded; unmarked classes are not counted as absent.</p>
      </Card>

      <Card icon="marks" title="Assessment marks" pad={false}>
        {p.marks.length === 0 ? <Empty title="No assessments for this section yet" /> : (
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr><th className={th}>Subject</th><th className={th}>Assessment</th><th className={th}>Category</th><th className={`${th} text-right`}>Score</th><th className={`${th} text-right`}>Percentage</th></tr></thead>
            <tbody>{p.marks.map((m) => (
              <tr key={m.assessmentId}><td className={td}>{m.subjectCode}</td><td className={td}>{m.name}{m.date && <span className="text-muted"> · {formatDate(m.date)}</span>}</td>
                <td className={td}>{isCategory(m.category) ? categoryLabel(m.category) : m.category}</td>
                <td className={`${td} num text-right`}>{m.score === null ? <span className="text-muted">Not entered</span> : `${m.score} / ${m.maxMarks}`}{m.corrected && <span className="ml-2"><Badge>corrected</Badge></span>}</td>
                <td className={`${td} num text-right`}>{pct(m.percent)}</td></tr>))}
            </tbody></table></div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card icon="classes" title="Class-by-class attendance" pad={false}>
          {p.sessions.length === 0 ? <Empty title="No classes recorded" /> : (
            <div className="max-h-[480px] overflow-auto"><table className="w-full text-[13px]">
              <thead className="sticky top-0"><tr><th className={th}>Date</th><th className={th}>Subject</th><th className={th}>Status</th></tr></thead>
              <tbody>{p.sessions.map((r) => (
                <tr key={r.sessionId}><td className={`${td} num whitespace-nowrap`}>{formatDate(r.date)}{r.slot && <span className="text-muted"> · {r.slot}</span>}</td><td className={td}>{r.subjectCode}</td>
                  <td className={td}>{r.status === "present" ? <Badge tone="ok">Present</Badge> : r.status === "absent" ? <Badge tone="bad">Absent</Badge> : r.status === "cancelled" ? <Badge tone="warn">Class cancelled</Badge> : <Badge>Unmarked</Badge>}
                    {r.corrected && <span className="ml-2"><Badge>corrected</Badge></span>}</td></tr>))}
              </tbody></table></div>
          )}
        </Card>
        <Card icon="history" title="Correction history" pad={false}>
          {p.history.length === 0 ? <Empty title="No changes recorded" /> : (
            <ul className="max-h-[480px] divide-y divide-line overflow-auto">{p.history.map((h) => (
              <li key={h.id} className="px-5 py-3 text-[13px]">
                <p className="font-medium">{ACTION_LABEL[h.action] ?? h.action}</p>
                {(h.before !== null || h.after !== null) && <p className="text-xs text-muted">{describe(h.before)}{h.before !== null && h.after !== null ? " → " : ""}{describe(h.after)}</p>}
                <p className="text-xs text-muted"><SourceLabel source={h.source} /> · {h.createdAt.toLocaleString("en-IN", { timeZone: tz, dateStyle: "medium", timeStyle: "short" })}</p>
              </li>))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function describe(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v !== "object") return String(v);
  return Object.entries(v as Record<string, unknown>).filter(([k]) => !/id$/i.test(k)).map(([k, x]) => `${k}: ${x}`).join(", ");
}
