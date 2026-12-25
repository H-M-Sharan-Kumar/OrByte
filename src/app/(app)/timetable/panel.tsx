"use client";

import { AppIcon } from "@/components/app-icons";
import { CalendarDays, Check, FileUp, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Notice, PageHeader, Select, Textarea, cx, td, th } from "@/components/ui";
import { api, errorText, fmtDate } from "@/lib/client";
import { notify } from "@/components/toaster";
import { Legend, StatusPill, subjectColor } from "@/components/status";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
type Kind = "class" | "lab_rotation" | "activity";
type Opt = { subjectCode: string; group?: string; staff?: string; subjectName?: string };
type Entry = {
  id: string; timetableId: string; day: number; start: string; end: string; label: string; kind: Kind; options: Opt[];
  staff: string | null; room: string | null; needsReview: boolean; reviewNote: string | null; sectionId?: string; sectionName?: string;
};
type Week = { date: string; entries: Entry[]; staff: string[]; subjects: { code: string; name: string }[]; versions: { sectionId: string; room: string | null }[] };
type DayOpt = Opt & { sectionSubjectId: string | null; sessionId: string | null; state: string; rescheduledTo: string | null };
type Period = {
  entryId: string; sectionId: string; sectionName: string; start: string; end: string; slot: string; label: string; kind: Kind;
  staff: string | null; room: string | null; needsReview: boolean; reviewNote: string | null; holiday: string | null; options: DayOpt[];
};
type Day = { date: string; periods: Period[]; hasTimetable: boolean };
type Version = {
  id: string; sectionId: string; sectionName: string; semester: string; room: string | null; status: string; state: string;
  effectiveFrom: string | null; effectiveTo: string | null; sourceNote: string | null; entries: number; review: number;
};
type Holiday = { id: string; date: string; label: string; sectionId: string | null; sectionName: string | null };
type Issue = { severity: "error" | "warning"; section?: string; day?: number; time?: string; message: string };
type ImportPreview = {
  meta: { yearLabel: string | null; semester: string | null; effectiveFrom: string | null; source: string | null };
  sections: { name: string; room: string | null; exists: boolean; entries: (Omit<Entry, "id" | "timetableId">)[]; notes: string[] }[];
  create: { year: string | null; sections: string[]; subjects: { code: string; name: string }[] };
  review: { section: string; day: number; start: string; end: string; label: string; note: string | null }[];
  issues: Issue[]; canImport: boolean; hash: string;
};
type Tab = "week" | "day" | "versions" | "holidays";

const STATE: Record<string, { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "info" }> = {
  conducted: { label: "Conducted", tone: "ok" }, cancelled: { label: "Cancelled", tone: "warn" }, rescheduled: { label: "Rescheduled", tone: "warn" },
  holiday: { label: "Holiday", tone: "info" }, scheduled: { label: "Scheduled · not recorded", tone: "neutral" }, upcoming: { label: "Upcoming", tone: "neutral" },
};
const KIND: Record<Kind, string> = { class: "Class", lab_rotation: "Lab rotation", activity: "Activity" };
const range = (e: { start: string; end: string }) => `${e.start}–${e.end}`;

export function TimetablePanel(props: { today: string; sections: { id: string; name: string }[]; versions: Version[]; week: Week; day: Day; holidays: Holiday[] }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("week");
  const [busy, setBusy] = useState("");
  const [week, setWeek] = useState(props.week);
  // One section at a time keeps the week readable; "All sections" stays available.
  useEffect(() => { if (props.sections[0]) void loadWeek(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [wf, setWf] = useState({ date: props.today, sectionId: props.sections[0]?.id ?? "", subject: "", staff: "" });
  const [by, setBy] = useState<"section" | "staff">("section");
  const [allStaff, setAllStaff] = useState<string[]>([]);
  /** Staff view: one person's week across every section. Names are matched exactly as printed. */
  const showStaff = (name?: string) => run("week", async () => {
    let list = allStaff;
    if (!list.length) { list = (await api<Week>(`timetable/week?${qs({ date: wf.date })}`)).staff; setAllStaff(list); }
    const f = { date: wf.date, sectionId: "", subject: "", staff: name ?? (list.includes(wf.staff) ? wf.staff : list[0] ?? "") };
    setBy("staff"); setWf(f);
    setWeek(await api<Week>(`timetable/week?${qs(f)}`));
  });
  const showSection = () => { const f = { date: wf.date, sectionId: props.sections[0]?.id ?? "", subject: "", staff: "" }; setBy("section"); setWf(f); void loadWeek(f); };
  const [day, setDay] = useState(props.day);
  const [df, setDf] = useState({ date: props.today, sectionId: "" });

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label);
    try { const m = await fn(); if (m) notify.done(m); } catch (e) { notify.fail(e); } finally { setBusy(""); }
  }
  const qs = (o: Record<string, string>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
  const loadWeek = (f = wf) => run("week", async () => { setWeek(await api<Week>(`timetable/week?${qs(f)}`)); });
  const loadDay = (f = df) => run("day", async () => { setDay(await api<Day>(`timetable/day?${qs(f)}`)); });
  const refreshAll = async () => { router.refresh(); await Promise.all([api<Week>(`timetable/week?${qs(wf)}`).then(setWeek), api<Day>(`timetable/day?${qs(df)}`).then(setDay)]); };

  const flagged = week.entries.filter((e) => e.needsReview);
  const tabs: [Tab, string][] = [["week", "Week"], ["day", "Day"], ["versions", "Versions & import"], ["holidays", "Holidays"]];

  return (
    <>
      <PageHeader title="Timetable" icon={<AppIcon name="timetable" size="lg" />} description="Each section's published schedule. A scheduled period is never counted as a class until you record it." />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Timetable views">
        {tabs.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={cx("rounded-lg border px-3 py-1.5 text-[13px]", tab === t ? "border-ink bg-ink text-white" : "border-line bg-white hover:bg-side")}>{label}</button>
        ))}
      </div>

      {tab === "week" && (
        <>
          <Card>
            <div className="flex flex-col gap-4">
              <div className="inline-flex w-fit rounded-lg border border-line p-0.5" role="tablist" aria-label="Timetable for">
                {([["section", "Section timetable"], ["staff", "Staff timetable"]] as const).map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={by === k} onClick={() => (k === "staff" ? void showStaff() : showSection())}
                    className={cx("rounded-md px-3 py-1 text-[13px] font-medium", by === k ? "bg-ink text-white" : "text-muted hover:text-ink")}>{label}</button>
                ))}
              </div>
              {by === "section" ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
                  <Field label="Week containing"><Input type="date" value={wf.date} onChange={(e) => { const f = { ...wf, date: e.target.value }; setWf(f); if (e.target.value) void loadWeek(f); }} /></Field>
                  <Field label="Section"><Select value={wf.sectionId} onChange={(e) => { const f = { ...wf, sectionId: e.target.value, subject: "" }; setWf(f); void loadWeek(f); }}>
                    <option value="">All sections</option>{props.sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</Select></Field>
                  <Field label="Subject"><Select value={wf.subject} onChange={(e) => { const f = { ...wf, subject: e.target.value }; setWf(f); void loadWeek(f); }}>
                    <option value="">All subjects</option>{week.subjects.map((s) => <option key={s.code} value={s.code}>{s.name} · {s.code}</option>)}</Select></Field>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_2fr] md:items-end">
                  <Field label="Week containing"><Input type="date" value={wf.date} onChange={(e) => { const f = { ...wf, date: e.target.value }; setWf(f); if (e.target.value) void loadWeek(f); }} /></Field>
                  <Field label="Staff member (name as printed)"><Select value={wf.staff} onChange={(e) => void showStaff(e.target.value)}>
                    {allStaff.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
                </div>
              )}
            </div>
          </Card>
          {by === "staff" && wf.staff && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {([
                ["Periods this week", String(week.entries.length)],
                ["Sections", [...new Set(week.entries.map((e) => e.sectionName))].sort().join(", ") || "—"],
                ["Teaches", [...new Set(week.entries.flatMap((e) => (e.kind === "lab_rotation"
                  ? e.options.filter((o) => staffOf(o.staff).includes(wf.staff)).map((o) => o.subjectName ?? o.subjectCode)
                  : [e.label])))].join(", ") || "—"],
              ] as const).map(([k, v]) => (
                <div key={k} className="rounded-[10px] border border-line bg-white px-5 py-4"><p className="text-xs text-muted">{k}</p><p className="mt-1 text-[15px] font-semibold">{v}</p></div>
              ))}
            </div>
          )}
          <Card icon="timetable" title={by === "staff" && wf.staff ? `${wf.staff} · week of ${fmtDate(week.date)}` : `Week of ${fmtDate(week.date)}`} pad={false}
            action={by === "section" && wf.sectionId ? <span className="max-w-[50%] truncate text-xs text-muted">{week.versions.find((v) => v.sectionId === wf.sectionId)?.room}</span> : undefined}>
            {week.entries.length === 0 ? (
              week.versions.length > 0 ? (
                <Empty title="No periods match" action={<Button onClick={showSection}>Clear filters</Button>}>Nothing in this week&apos;s timetable matches the selected filters.</Empty>
              ) : (
                <Empty title="No timetable in effect" action={<Button onClick={() => setTab("versions")}>Import or publish a timetable</Button>}>Nothing is published for this week.</Empty>
              )
            ) : (
              <div className="divide-y divide-line">
                {[1, 2, 3, 4, 5, 6].map((d) => {
                  const list = week.entries.filter((e) => e.day === d).sort((a, b) => a.start.localeCompare(b.start) || (a.sectionName ?? "").localeCompare(b.sectionName ?? ""));
                  return (
                    <div key={d} className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-[96px_1fr]">
                      <p className="pt-2 text-[13px] font-semibold">{DAYS[d - 1].slice(0, 3)}</p>
                      {list.length === 0 ? <p className="pt-2 text-[13px] text-muted">No classes</p> : (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                          {list.map((e) => <EntryChip key={e.id} e={e} showSection={!wf.sectionId} person={by === "staff" ? wf.staff : undefined} />)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
          {flagged.length > 0 && (
            <Card icon="verify" title={`Needs verification against the printed timetable (${flagged.length})`}>
              <ul className="flex flex-col divide-y divide-line">{flagged.map((e) => (
                <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5 text-[13px] first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">Section {e.sectionName} · {DAYS[e.day - 1]} <span className="num">{range(e)}</span> · {e.label}</p>
                    <p className="text-xs text-muted">{e.reviewNote}</p>
                  </div>
                  <Button variant="ghost" busy={busy === `v${e.id}`} onClick={() => run(`v${e.id}`, async () => { await api(`timetable/entries/${e.id}/verify`, { method: "POST" }); await refreshAll(); return "Marked as checked against the printed timetable."; })}><Check className="size-4" aria-hidden />Checked, matches the print</Button>
                </li>))}
              </ul>
            </Card>
          )}
        </>
      )}

      {tab === "day" && (
        <>
          <Card>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
              <Field label="Date"><Input type="date" value={df.date} onChange={(e) => { const f = { ...df, date: e.target.value }; setDf(f); if (e.target.value) void loadDay(f); }} /></Field>
              <Field label="Section"><Select value={df.sectionId} onChange={(e) => { const f = { ...df, sectionId: e.target.value }; setDf(f); void loadDay(f); }}>
                <option value="">All sections</option>{props.sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</Select></Field>
              <Button onClick={() => { const f = { ...df, date: props.today }; setDf(f); void loadDay(f); }}>Today</Button>
            </div>
          </Card>
          <DayList day={day} busy={busy} today={props.today} onStatus={(p, o, status, rescheduledTo) => run(`st${p.entryId}${o.subjectCode}`, async () => {
            await api("attendance/status", { body: { sectionSubjectId: o.sectionSubjectId, date: day.date, timetableEntryId: p.entryId, status, rescheduledTo } });
            await refreshAll();
            return status === "cancelled" ? "Recorded as cancelled. It is not counted in attendance." : `Recorded as rescheduled to ${rescheduledTo}. It is not counted on ${fmtDate(day.date)}.`;
          })} />
        </>
      )}

      {tab === "versions" && <Versions versions={props.versions} sections={props.sections} today={props.today} busy={busy} run={run} refresh={refreshAll} />}

      {tab === "holidays" && <Holidays holidays={props.holidays} sections={props.sections} busy={busy} run={run} refresh={refreshAll} />}
    </>
  );
}

const staffOf = (s?: string | null) => (s ?? "").split(" / ").map((x) => x.trim()).filter(Boolean);

function EntryChip({ e, showSection, person }: { e: Entry; showSection: boolean; person?: string }) {
  // In a staff timetable, a lab rotation shows only the lab(s) that person takes.
  const mine = person && e.kind === "lab_rotation" ? e.options.filter((o) => staffOf(o.staff).includes(person)) : [];
  if (mine.length) {
    const color = subjectColor(mine[0].subjectCode);
    return (
      <div className="relative flex flex-col gap-0.5 overflow-hidden rounded-lg py-2 pl-3.5 pr-2.5 text-[13px]" style={{ background: `${color}12` }} title={[e.label, e.reviewNote].filter(Boolean).join("\n")}>
        <span className="absolute inset-y-0 left-0 w-1" style={{ background: color }} aria-hidden />
        <span className="num text-[11px] text-muted">{range(e)}</span>
        <span className="font-semibold leading-snug">{mine.map((o) => o.subjectName ?? o.subjectCode).join(", ")}</span>
        <span className="truncate text-[11px] text-muted">Sec {e.sectionName} · group {mine.map((o) => o.group).join(", ")}</span>
      </div>
    );
  }
  const lab = e.kind === "lab_rotation";
  const color = e.kind === "class" ? subjectColor(e.options[0]?.subjectCode) : lab ? "#475569" : "#cbd5e1";
  const people = e.staff ?? e.options.map((o) => o.staff).filter(Boolean).join(" · ");
  return (
    <div className="relative flex flex-col gap-0.5 overflow-hidden rounded-lg py-2 pl-3.5 pr-2.5 text-[13px]" style={{ background: `${color}12` }}
      title={[e.label, people, e.room, e.reviewNote].filter(Boolean).join("\n")}>
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: color }} aria-hidden />
      <span className="num flex items-center justify-between gap-1 text-[11px] text-muted">
        {range(e)}
        {e.needsReview && <span className="size-1.5 rounded-full bg-[#c2410c]" aria-label="Needs verification" />}
      </span>
      <span className="font-semibold leading-snug">{lab ? "Lab rotation" : e.label}</span>
      {lab && <span className="text-[11px] leading-snug text-ink-2">{e.options.map((o) => `${o.group} ${o.subjectName?.replace(/ Lab$/, "") ?? o.subjectCode}`).join(" · ")}</span>}
      <span className="truncate text-[11px] text-muted">{showSection ? `Sec ${e.sectionName}` : people.split(" / ")[0]}</span>
    </div>
  );
}

function DayList({ day, busy, today, onStatus }: {
  day: Day; busy: string; today: string;
  onStatus: (p: Period, o: DayOpt, status: "cancelled" | "rescheduled", rescheduledTo?: string) => void;
}) {
  if (!day.hasTimetable) return <Card><Empty title="No timetable in effect on this date">Publish a timetable first, or record the class from Attendance.</Empty></Card>;
  if (!day.periods.length) return <Card><Empty title={`Nothing scheduled on ${fmtDate(day.date)}`}>No periods are printed for this day.</Empty></Card>;
  return (
    <Card icon="clock" title={`${DAYS[(new Date(`${day.date}T00:00:00Z`).getUTCDay() + 6) % 7]}, ${fmtDate(day.date)}`} pad={false} action={<Legend states={["scheduled", "conducted", "cancelled", "rescheduled", "holiday"]} />}>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead><tr><th className={th}>Time</th><th className={th}>Section</th><th className={th}>Period</th><th className={th}>What happened</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{day.periods.flatMap((p) => (p.options.length ? p.options : [null]).map((o, i) => (
            <tr key={`${p.entryId}${i}`} className="align-top">
              <td className={`${td} num whitespace-nowrap`}>{i === 0 ? range(p) : ""}</td>
              <td className={td}>{i === 0 ? p.sectionName : ""}</td>
              <td className={td}>
                {o ? <><span className="font-medium">{o.subjectCode}</span> {o.subjectName}{o.group && <span className="text-muted"> · group {o.group}</span>}</> : <span className="font-medium">{p.label}</span>}
                {i === 0 && p.needsReview && <p className="mt-1 text-xs text-warn">{p.reviewNote}</p>}
                {i === 0 && p.holiday && <p className="mt-1 text-xs text-link">Holiday: {p.holiday}</p>}
              </td>
              <td className={td}>{o ? <><StatusPill state={o.state} />{o.rescheduledTo && <p className="mt-1 text-xs text-muted">to {o.rescheduledTo}</p>}</> : <span className="text-xs text-muted">{KIND[p.kind]} · no attendance</span>}</td>
              <td className={`${td} text-right`}>
                {o?.sectionSubjectId && o.state !== "conducted" && (
                  <div className="flex flex-wrap justify-end gap-1">
                    {day.date <= today && <Link className="inline-flex h-8 items-center rounded-lg border border-line px-3 text-[13px] hover:bg-side"
                      href={`/attendance?${new URLSearchParams({ ss: o.sectionSubjectId, date: day.date, entry: p.entryId })}`}>Record attendance</Link>}
                    {o.state !== "cancelled" && <Button variant="ghost" busy={busy === `st${p.entryId}${o.subjectCode}`} onClick={() => { if (confirm(`Record ${o.subjectCode} on ${fmtDate(day.date)} ${range(p)} as cancelled? It will not count in attendance.`)) onStatus(p, o, "cancelled"); }}>Cancelled</Button>}
                    <Button variant="ghost" onClick={() => {
                      const to = prompt("Moved to which date (and time)? For example 2026-09-12 or 2026-09-12 10:45-11:35");
                      if (to) onStatus(p, o, "rescheduled", to.trim());
                    }}>Rescheduled</Button>
                  </div>
                )}
                {o?.state === "conducted" && <Link className="text-link" href={`/attendance?${new URLSearchParams({ ss: o.sectionSubjectId!, date: day.date, entry: p.entryId })}`}>View / edit</Link>}
              </td>
            </tr>
          )))}</tbody>
        </table>
      </div>
    </Card>
  );
}

type Runner = (label: string, fn: () => Promise<string | void>) => Promise<void>;

function Versions({ versions, sections, today, busy, run, refresh }: { versions: Version[]; sections: { id: string; name: string }[]; today: string; busy: string; run: Runner; refresh: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [newDraft, setNewDraft] = useState({ sectionId: sections[0]?.id ?? "", semester: "" });
  const tone = { current: "ok", upcoming: "info", past: "neutral", draft: "warn" } as const;

  return (
    <>
      <Card icon="versions" title="Versions" pad={false}>
        {versions.length === 0 ? <Empty title="No timetable yet">Import the printed timetable below, or start a draft by hand.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr><th className={th}>Section</th><th className={th}>Semester</th><th className={th}>In effect</th><th className={`${th} text-right`}>Periods</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{versions.map((v) => (
                <tr key={v.id}>
                  <td className={td}>Section {v.sectionName}</td>
                  <td className={td}>{v.semester}</td>
                  <td className={`${td} num whitespace-nowrap`}>{v.effectiveFrom ? `${fmtDate(v.effectiveFrom)} – ${v.effectiveTo ? fmtDate(v.effectiveTo) : "open"}` : "—"}</td>
                  <td className={`${td} num text-right`}>{v.entries}{v.review > 0 && <span className="text-warn"> · {v.review} to verify</span>}</td>
                  <td className={td}><Badge tone={tone[v.state as keyof typeof tone] ?? "neutral"}>{v.state}</Badge></td>
                  <td className={`${td} text-right`}>
                    <div className="flex flex-wrap justify-end gap-1">
                      {v.status === "draft" ? <>
                        <Button variant="ghost" onClick={() => setEditing(editing === v.id ? null : v.id)}>{editing === v.id ? "Close" : "Edit"}</Button>
                        <Button variant="ghost" busy={busy === `p${v.id}`} onClick={() => {
                          const from = prompt("Publish from which date? (YYYY-MM-DD). The section's current timetable ends the day before.", today);
                          if (from) void run(`p${v.id}`, async () => { await api(`timetable/versions/${v.id}/publish`, { body: { effectiveFrom: from.trim() } }); setEditing(null); await refresh(); return "Timetable published. Past attendance keeps its link to the old version."; });
                        }}>Publish</Button>
                        <Button variant="ghost" busy={busy === `x${v.id}`} onClick={() => { if (confirm("Discard this draft? Published versions are not affected.")) void run(`x${v.id}`, async () => { await api(`timetable/versions/${v.id}/discard`, { method: "POST" }); setEditing(null); await refresh(); return "Draft discarded."; }); }}><Trash2 className="size-4" aria-hidden /><span className="sr-only">Discard draft</span></Button>
                      </> : v.state !== "past" && (
                        <Button variant="ghost" busy={busy === `r${v.id}`} onClick={() => run(`r${v.id}`, async () => { const d = await api<{ id: string }>(`timetable/versions/${v.id}/revise`, { method: "POST" }); await refresh(); setEditing(d.id); return "Draft created from this version. Edit it, then publish with a new effective date."; })}>Revise</Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && <DraftEditor key={editing} id={editing} busy={busy} run={run} refresh={refresh} />}

      <Card icon="draft" title="Start an empty draft">
        <form className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end" onSubmit={(e) => { e.preventDefault(); void run("draft", async () => { const d = await api<{ id: string }>("timetable/drafts", { body: newDraft }); await refresh(); setEditing(d.id); return "Draft created."; }); }}>
          <Field label="Section"><Select value={newDraft.sectionId} onChange={(e) => setNewDraft({ ...newDraft, sectionId: e.target.value })} required>
            {sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</Select></Field>
          <Field label="Semester"><Input value={newDraft.semester} onChange={(e) => setNewDraft({ ...newDraft, semester: e.target.value })} placeholder="e.g. III" required maxLength={20} /></Field>
          <Button type="submit" busy={busy === "draft"} disabled={!sections.length}><Plus className="size-4" aria-hidden />Create draft</Button>
        </form>
      </Card>

      <Card icon="import" title="Import a printed timetable">
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-muted">Paste the Markdown transcription (sections, time columns and the staff table), or choose the .md file. You see exactly what will be created before anything is saved.</p>
          <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-[13px] hover:bg-side">
            <FileUp className="size-4" aria-hidden />Choose .md file
            <input type="file" accept=".md,.txt,text/markdown,text/plain" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setText(await f.text()); setPreview(null); } }} />
          </label>
          <Textarea value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} placeholder="# Section A — Semester III A …" className="min-h-40" />
          <div><Button variant="primary" disabled={!text.trim()} busy={busy === "ipre"} onClick={() => run("ipre", async () => { setPreview(await api<ImportPreview>("timetable/import/preview", { body: { text } })); })}>Preview import</Button></div>
          {preview && <ImportView p={preview} busy={busy} onImport={() => run("imp", async () => {
            const r = await api<{ created: { section: string; entries: number; review: number }[]; effectiveFrom: string }>("timetable/import", { body: { text, hash: preview.hash } });
            setPreview(null); setText(""); await refresh();
            return `Imported ${r.created.map((c) => `Section ${c.section} (${c.entries} periods${c.review ? `, ${c.review} to verify` : ""})`).join(", ")}, in effect from ${fmtDate(r.effectiveFrom)}.`;
          })} />}
        </div>
      </Card>
    </>
  );
}

function ImportView({ p, busy, onImport }: { p: ImportPreview; busy: string; onImport: () => void }) {
  const errors = p.issues.filter((i) => i.severity === "error"), warnings = p.issues.filter((i) => i.severity === "warning");
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-line p-4">
      <p className="text-[13px] font-semibold">Preview · nothing is saved yet</p>
      <p className="text-[13px]">Academic year {p.meta.yearLabel ?? "?"} · Semester {p.meta.semester ?? "?"} · in effect from {p.meta.effectiveFrom ? fmtDate(p.meta.effectiveFrom) : "?"}{p.meta.source && <span className="text-muted"> · {p.meta.source}</span>}</p>
      {(p.create.year || p.create.sections.length > 0 || p.create.subjects.length > 0) && (
        <Notice tone="info">Will also create: {[p.create.year && `academic year ${p.create.year}`, p.create.sections.length && `sections ${p.create.sections.join(", ")}`, p.create.subjects.length && `${p.create.subjects.length} subjects (${p.create.subjects.map((s) => s.code).join(", ")})`].filter(Boolean).join("; ")}. Subjects are assigned to each section as printed.</Notice>
      )}
      {errors.map((i, n) => <Notice key={`e${n}`} tone="bad">{i.message}</Notice>)}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {p.sections.map((s) => (
          <div key={s.name} className="rounded-lg border border-line p-3 text-[13px]">
            <p className="font-semibold">Section {s.name} {!s.exists && <Badge tone="info">new</Badge>}</p>
            <p className="num text-muted">{s.entries.length} periods · {s.entries.filter((e) => e.kind === "lab_rotation").length} lab rotations</p>
            <p className="text-xs text-muted">{s.room}</p>
            {s.notes.map((n) => <p key={n} className="text-xs text-muted">{n}</p>)}
          </div>
        ))}
      </div>
      {p.review.length > 0 && (
        <div><p className="mb-1 text-[13px] font-semibold">Kept exactly as printed, flagged for you to verify ({p.review.length})</p>
          <ul className="flex flex-col gap-1 text-xs">{p.review.map((r, i) => <li key={i}><span className="font-medium">Section {r.section}, {DAYS[r.day - 1]} {r.start}–{r.end}, {r.label}</span> <span className="text-muted">· {r.note}</span></li>)}</ul></div>
      )}
      {warnings.length > 0 && (
        <details className="text-[13px]"><summary className="cursor-pointer font-semibold">Possible clashes in the print ({warnings.length}) · shown for information, nothing is changed</summary>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-muted">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul></details>
      )}
      <div><Button variant="primary" disabled={!p.canImport} busy={busy === "imp"} onClick={onImport}><Check className="size-4" aria-hidden />Import and publish</Button></div>
    </div>
  );
}

type Row = { day: number; start: string; end: string; label: string; kind: Kind; codes: string; staff: string; room: string; needsReview: boolean; reviewNote: string | null };
const toRow = (e: Entry): Row => ({
  day: e.day, start: e.start, end: e.end, label: e.label, kind: e.kind, staff: e.staff ?? "", room: e.room ?? "", needsReview: e.needsReview, reviewNote: e.reviewNote,
  codes: e.options.map((o) => (o.group ? `${o.group}:${o.subjectCode}` : o.subjectCode)).join(", "),
});

function DraftEditor({ id, busy, run, refresh }: { id: string; busy: string; run: Runner; refresh: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [meta, setMeta] = useState<{ sectionName: string; semester: string; room: string; staffByCode: Map<string, string | undefined> } | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    api<{ sectionName: string; semester: string; room: string | null; entries: Entry[] }>(`timetable/versions/${id}`).then((d) => {
      setMeta({ sectionName: d.sectionName, semester: d.semester, room: d.room ?? "", staffByCode: new Map(d.entries.flatMap((e) => e.options.map((o) => [`${o.group ?? ""}:${o.subjectCode}`, o.staff] as const))) });
      setRows(d.entries.map(toRow));
    }).catch((e) => setLoadError(errorText(e)));
  }, [id]);
  if (loadError) return <Notice tone="bad">{loadError}</Notice>;
  if (rows === null) return <Card><p className="text-[13px] text-muted">Loading draft…</p></Card>;
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = () => run("save", async () => {
    const entries = rows.map((r) => ({
      day: Number(r.day), start: r.start, end: r.end, label: r.label, kind: r.kind, staff: r.staff || null, room: r.room || null,
      needsReview: r.needsReview, reviewNote: r.reviewNote,
      options: r.codes.split(",").map((c) => c.trim()).filter(Boolean).map((c) => {
        const [g, code] = c.includes(":") ? c.split(":").map((x) => x.trim()) : [undefined, c];
        return { subjectCode: code.toUpperCase(), ...(g ? { group: g } : {}), ...(meta?.staffByCode.get(`${g ?? ""}:${code.toUpperCase()}`) ? { staff: meta!.staffByCode.get(`${g ?? ""}:${code.toUpperCase()}`) } : {}) };
      }),
    }));
    try {
      await api(`timetable/versions/${id}`, { method: "PATCH", body: { entries, room: meta?.room || null, semester: meta?.semester } });
      setIssues([]);
    } catch (e) {
      const details = (e as { details?: Issue[] }).details;
      if (details) setIssues(details);
      throw e;
    }
    await refresh();
    return "Draft saved. Publish it when it is ready.";
  });
  return (
    <Card icon="edit" title={`Editing draft · Section ${meta?.sectionName ?? ""}`}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="Semester"><Input value={meta?.semester ?? ""} onChange={(e) => setMeta(meta && { ...meta, semester: e.target.value })} maxLength={20} /></Field>
          <Field label="Classroom"><Input value={meta?.room ?? ""} onChange={(e) => setMeta(meta && { ...meta, room: e.target.value })} maxLength={200} /></Field>
        </div>
        <p className="text-xs text-muted">Subjects: one code for a class; for a lab rotation list group:code pairs, e.g. A1:1BAI306L, A2:1BAI308L. Leave empty for activities (no attendance).</p>
        {issues.map((i, n) => <Notice key={n} tone={i.severity === "error" ? "bad" : "warn"}>{i.day ? `${DAYS[i.day - 1]} ${i.time}: ` : ""}{i.message}</Notice>)}
        <div className="overflow-x-auto rounded-[10px] border border-line">
          <table className="w-full text-[13px]">
            <thead><tr><th className={th}>Day</th><th className={th}>Start</th><th className={th}>End</th><th className={th}>Label as printed</th><th className={th}>Kind</th><th className={th}>Subjects</th><th className={th}>Staff</th><th className={th}><span className="sr-only">Remove</span></th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i}>
                <td className={td}><Select aria-label="Day" value={r.day} onChange={(e) => set(i, { day: Number(e.target.value) })}>{DAYS.map((d, n) => <option key={d} value={n + 1}>{d.slice(0, 3)}</option>)}</Select></td>
                <td className={td}><Input aria-label="Start" type="time" value={r.start} onChange={(e) => set(i, { start: e.target.value })} className="w-28" /></td>
                <td className={td}><Input aria-label="End" type="time" value={r.end} onChange={(e) => set(i, { end: e.target.value })} className="w-28" /></td>
                <td className={td}><Input aria-label="Label" value={r.label} onChange={(e) => set(i, { label: e.target.value })} className="min-w-48" /></td>
                <td className={td}><Select aria-label="Kind" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Kind })}>{(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</Select></td>
                <td className={td}><Input aria-label="Subject codes" value={r.codes} onChange={(e) => set(i, { codes: e.target.value })} className="min-w-40 font-mono" /></td>
                <td className={td}><Input aria-label="Staff" value={r.staff} onChange={(e) => set(i, { staff: e.target.value })} className="min-w-40" /></td>
                <td className={td}><button className="rounded p-1 text-muted hover:bg-side" aria-label="Remove period" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button></td>
              </tr>))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setRows([...rows, { day: 1, start: "09:00", end: "09:50", label: "", kind: "class", codes: "", staff: "", room: "", needsReview: false, reviewNote: null }])}><Plus className="size-4" aria-hidden />Add period</Button>
          <Button variant="primary" busy={busy === "save"} onClick={save}>Save draft</Button>
        </div>
      </div>
    </Card>
  );
}

function Holidays({ holidays, sections, busy, run, refresh }: { holidays: Holiday[]; sections: { id: string; name: string }[]; busy: string; run: Runner; refresh: () => Promise<void> }) {
  const [form, setForm] = useState({ date: "", sectionId: "", label: "" });
  return (
    <Card icon="holiday" title="Holidays and days without classes">
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">Periods on these dates show as holidays. Nothing is recorded automatically; you can still record a class if it was held.</p>
        <form className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1fr_2fr_auto] md:items-end" onSubmit={(e) => { e.preventDefault(); void run("hol", async () => { await api("holidays", { body: { ...form, sectionId: form.sectionId || null } }); setForm({ date: "", sectionId: "", label: "" }); await refresh(); return "Holiday added."; }); }}>
          <Field label="Date"><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></Field>
          <Field label="Applies to"><Select value={form.sectionId} onChange={(e) => setForm({ ...form, sectionId: e.target.value })}>
            <option value="">All sections</option>{sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</Select></Field>
          <Field label="Reason"><Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required maxLength={80} placeholder="e.g. Gandhi Jayanti" /></Field>
          <Button type="submit" busy={busy === "hol"}><CalendarDays className="size-4" aria-hidden />Add</Button>
        </form>
        {holidays.length === 0 ? <p className="text-[13px] text-muted">No upcoming holidays recorded.</p> : (
          <ul className="flex flex-col divide-y divide-line">{holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
              <span><span className="num font-medium">{fmtDate(h.date)}</span> · {h.label} <span className="text-muted">· {h.sectionName ? `Section ${h.sectionName}` : "All sections"}</span></span>
              <Button variant="ghost" busy={busy === `hr${h.id}`} onClick={() => run(`hr${h.id}`, async () => { await api(`holidays/${h.id}/remove`, { method: "POST" }); await refresh(); return "Holiday removed."; })}>Remove</Button>
            </li>))}
          </ul>
        )}
      </div>
    </Card>
  );
}
