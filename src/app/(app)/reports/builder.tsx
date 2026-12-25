"use client";

import { AppIcon } from "@/components/app-icons";
import { Download } from "lucide-react";
import { ExcelIcon, SourceLabel } from "@/components/brand";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, PageHeader, Select, td, th } from "@/components/ui";
import { gooeyToast } from "goey-toast";
import { notify } from "@/components/toaster";
import { api } from "@/lib/client";

type Opt = { id: string; name?: string; label?: string };
type Job = { id: string; request: { type: string; scope: string }; source: string; status: string; filename: string | null; error: string | null; createdAt: string };
type StudentOpt = { id: string; usn: string; name: string; sectionId: string };
const TYPES = [["attendance", "Attendance"], ["marks", "Marks"], ["complete", "Complete (attendance and marks)"]] as const;

export function ReportBuilder({ sections, subjects, preset, jobs }: { sections: Opt[]; subjects: Opt[]; preset: StudentOpt | null; jobs: Job[] }) {
  const router = useRouter();
  const [type, setType] = useState("complete");
  const [scope, setScope] = useState(preset ? "student" : "section");
  const [sectionId, setSectionId] = useState(preset?.sectionId ?? sections[0]?.id ?? "");
  const [studentId, setStudentId] = useState(preset?.id ?? "");
  const [students, setStudents] = useState<StudentOpt[]>(preset ? [preset] : []);
  const [subjectId, setSubjectId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (scope !== "student" || !sectionId) return;
    let live = true;
    api<StudentOpt[]>(`students?sectionId=${sectionId}`).then((list) => {
      if (!live) return;
      setStudents(list);
      setStudentId((cur) => (list.some((s) => s.id === cur) ? cur : list[0]?.id ?? ""));
    }).catch((e) => live && notify.fail(e, "Could not load students"));
    return () => { live = false; };
  }, [scope, sectionId]);

  async function generate() {
    setBusy(true);
    try {
      const r = await api<{ id: string; filename: string }>("reports", { body: {
        type, scope,
        sectionId: scope === "section" ? sectionId : undefined,
        studentId: scope === "student" ? studentId : undefined,
        subjectId: subjectId || undefined, from: from || undefined, to: to || undefined,
      } });
      const file = `/api/v1/reports/${r.id}/file`;
      window.location.href = file;
      gooeyToast.success("Report ready", { description: r.filename, action: { label: "Download again", onClick: () => { window.location.href = file; } } });
      router.refresh();
    } catch (e) { notify.fail(e, "Report not created"); } finally { setBusy(false); }
  }

  if (!sections.length) {
    return (<><PageHeader title="Excel Reports" icon={<AppIcon name="reports" size="lg" />} /><Card><Empty title="Nothing to report yet">Set up sections and students first.</Empty></Card></>);
  }

  return (
    <>
      <PageHeader title="Excel Reports" icon={<AppIcon name="reports" size="lg" />} description="The same workbook is delivered here and on WhatsApp: profile, attendance detail and summary, marks, academic summary and report metadata." />
      <Card icon="reports" title="Build a report">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void generate(); }}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Report type"><Select value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="For"><Select value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="student">One student</option><option value="section">One section</option><option value="all">All sections</option></Select></Field>
            {scope !== "all" && <Field label="Section"><Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>{sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</Select></Field>}
            {scope === "student" && <Field label="Student"><Select value={studentId} onChange={(e) => setStudentId(e.target.value)} disabled={!students.length}>
              {students.length ? students.map((s) => <option key={s.id} value={s.id}>{s.usn} {s.name}</option>) : <option>No students in this section</option>}</Select></Field>}
            <Field label="Subject"><Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}><option value="">All subjects</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></Field>
            <Field label="From (optional)"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To (optional)"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
          <div><Button variant="primary" type="submit" busy={busy} disabled={scope === "student" && !studentId}><ExcelIcon />Generate and download</Button></div>
        </form>
      </Card>

      <Card icon="history" title="Recent reports" pad={false}>
        {jobs.length === 0 ? <Empty title="No reports yet" /> : (
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr><th className={th}>File</th><th className={th}>Requested from</th><th className={th}>When</th><th className={th}>Status</th><th className={th}><span className="sr-only">Download</span></th></tr></thead>
            <tbody>{jobs.map((j) => (
              <tr key={j.id}>
                <td className={td}>{j.filename ?? `${j.request.type} · ${j.request.scope}`}</td>
                <td className={td}><SourceLabel source={j.source} /></td>
                <td className={`${td} num whitespace-nowrap`}>{new Date(j.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                <td className={td}>{j.status === "ready" ? <Badge tone="ok">Ready</Badge> : j.status === "failed" ? <span title={j.error ?? ""}><Badge tone="bad">Failed</Badge></span> : <Badge tone="warn">Preparing</Badge>}</td>
                <td className={`${td} text-right`}>{j.status === "ready" && <a className="inline-flex items-center gap-1 text-link" href={`/api/v1/reports/${j.id}/file`}><Download className="size-4" aria-hidden />Download</a>}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </Card>
    </>
  );
}
