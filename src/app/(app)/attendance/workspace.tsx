"use client";

import { AppIcon } from "@/components/app-icons";
import { Camera, Check, ListChecks, Type, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Notice, PageHeader, Select, Textarea, cx, td, th } from "@/components/ui";
import { api, fmtDate } from "@/lib/client";
import { StatusPill, subjectColor } from "@/components/status";
import { notify } from "@/components/toaster";
import { SourceLabel } from "@/components/brand";

type ClassOpt = { id: string; sectionId: string; label: string; students: number };
type Session = { id: string; date: string; slot: string; status: string; source: string; sectionSubjectId: string; sectionName: string; subjectCode: string; present: number; absent: number; unmarked: number; corrected: number };
type Person = { studentId: string; usn: string; name: string };
type Issue = { type: string; token: string; message: string; blocking: boolean };
type Preview = {
  operationId: string | null; canConfirm: boolean; class: { sectionName: string; subjectCode: string; subjectName: string; date: string; slot: string };
  existingSession: { status: string } | null; counts: { total: number; present: number; absent: number; unmarked: number };
  absent: Person[]; unmarked: Person[]; corrections: (Person & { from: string; to: string })[]; changedCount: number; issues: Issue[];
  needsDecision: { unlistedCount: number } | null; filledUnlisted: { status: string; count: number } | null;
};
type Sheet = { session: { status: string; rescheduledTo?: string | null } | null; students: { id: string; usn: string; name: string; status: "present" | "absent" | null; corrected: boolean }[] };
type Unclear = { token: string; note: string };
type Mode = "list" | "text" | "photo";
type Scheduled = { entryId: string; sectionName: string; start: string; end: string; slot: string; label: string; holiday: string | null; needsReview: boolean;
  options: { subjectCode: string; subjectName?: string; group?: string; sectionSubjectId: string | null; state: string }[] };
type Picked = { entryId: string; label: string; start: string; end: string };

const tokens = (s: string) => s.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);

export function AttendanceWorkspace({ classes, sessions, today, visionReady, initial }: {
  classes: ClassOpt[]; sessions: Session[]; today: string; visionReady: boolean; initial?: { sectionSubjectId?: string; date?: string; entryId?: string };
}) {
  const router = useRouter();
  const [cls, setCls] = useState(initial?.sectionSubjectId && classes.some((c) => c.id === initial.sectionSubjectId) ? initial.sectionSubjectId : classes[0]?.id ?? "");
  const [date, setDate] = useState(initial?.date ?? today);
  const [slot, setSlot] = useState("");
  const [entry, setEntry] = useState<Picked | null>(null);
  const [scheduled, setScheduled] = useState<Scheduled[] | null>(null);
  const [secTab, setSecTab] = useState("");
  const [mode, setMode] = useState<Mode>("list");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [marks, setMarks] = useState<Record<string, "present" | "absent" | null>>({});
  const [presentText, setPresentText] = useState("");
  const [absentText, setAbsentText] = useState("");
  const [unlisted, setUnlisted] = useState<"ask" | "present" | "absent" | "leave">("ask");
  const [media, setMedia] = useState<{ id: string; unclear: Unclear[] } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");

  const key = { sectionSubjectId: cls, date, slot: entry ? `${entry.start}-${entry.end}` : slot.trim() || undefined, timetableEntryId: entry?.entryId };
  const reset = () => { setPreview(null); setError(""); };

  // The timetable proposes the classes for the chosen date; nothing is recorded until the faculty saves.
  useEffect(() => {
    let live = true;
    setScheduled(null);
    api<{ periods: Scheduled[] }>(`timetable/day?date=${date}`).then((d) => {
      if (!live) return;
      setScheduled(d.periods);
      if (initial?.entryId && date === initial.date) {
        const p = d.periods.find((x) => x.entryId === initial.entryId);
        const o = p?.options.find((x) => x.sectionSubjectId === initial.sectionSubjectId);
        if (p && o) pick(p, o);
      }
    }).catch(() => live && setScheduled([]));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  function pick(p: Scheduled, o: Scheduled["options"][number]) {
    if (!o.sectionSubjectId) return;
    const picked = { entryId: p.entryId, label: `${p.start}–${p.end}`, start: p.start, end: p.end };
    setCls(o.sectionSubjectId); setEntry(picked); setSlot(""); setMode("list");
    void loadSheet({ sectionSubjectId: o.sectionSubjectId, date, slot: `${p.start}-${p.end}`, timetableEntryId: p.entryId });
  }

  async function run<T>(label: string, fn: () => Promise<T>) {
    setBusy(label); setError("");
    try { return await fn(); } catch (e) { notify.fail(e); } finally { setBusy(""); }
  }

  const loadSheet = (k: { sectionSubjectId: string; date: string; slot?: string; timetableEntryId?: string } = key) => run("sheet", async () => {
    reset();
    const q = new URLSearchParams({ sectionSubjectId: k.sectionSubjectId, date: k.date, ...(k.slot ? { slot: k.slot } : {}) }); // timetable periods are stored with their times as the slot
    const s = await api<Sheet>(`attendance/class?${q}`);
    setSheet(s);
    setMarks(Object.fromEntries(s.students.map((st) => [st.id, st.status])));
  });

  async function requestPreview(body: Record<string, unknown>) {
    await run("preview", async () => {
      setPreview(await api<Preview>("attendance/preview", { body: { ...key, ...body } }));
    });
  }

  function previewFromList() {
    if (!sheet) return;
    const by = (st: string) => sheet.students.filter((s) => marks[s.id] === st).map((s) => s.usn);
    return requestPreview({ present: by("present"), absent: by("absent"), unlisted: "leave" });
  }
  function previewFromText(decision = unlisted) {
    const p = tokens(presentText), a = tokens(absentText);
    const listed = new Set([...p, ...a].map((t) => t.toUpperCase()));
    const unclear = media?.unclear.filter((u) => !u.token || !listed.has(u.token.toUpperCase()));
    return requestPreview({ present: p, absent: a, unlisted: decision, mediaId: media?.id, unclear: unclear?.length ? unclear : undefined });
  }

  async function uploadPhoto(file: File) {
    await run("photo", async () => {
      reset();
      const form = new FormData();
      form.append("file", file);
      const r = await api<{ mediaId: string; tokens?: { present: string[]; absent: string[]; unclear: Unclear[] }; message?: string }>("attendance/image", { form });
      if (!r.tokens) {
        setMedia({ id: r.mediaId, unclear: [] });
        setMode("text");
        setError(`${r.message ?? "The photo could not be read."} The photo is kept with this record. Enter the attendance below.`);
        return;
      }
      setMedia({ id: r.mediaId, unclear: r.tokens.unclear });
      setPresentText(r.tokens.present.join(", "));
      setAbsentText(r.tokens.absent.join(", "));
      setMode("text");
      notify.info("Photo read", "Check every entry against the sheet before you save.");
    });
  }

  async function confirm() {
    if (!preview?.operationId) return;
    await run("confirm", async () => {
      const r = await api<{ saved: number; corrected: number; present: number; absent: number; total: number; label: string }>(`operations/${preview.operationId}/confirm`, { method: "POST" });
      setPreview(null); setMedia(null); setPresentText(""); setAbsentText(""); setUnlisted("ask");
      if (sheet) await loadSheet();
      notify.ok("Attendance saved", `${r.label}. Present ${r.present} · Absent ${r.absent} of ${r.total}.${r.corrected ? ` ${r.corrected} corrected.` : ""}`);
      router.refresh();
    });
  }
  async function discard() {
    if (preview?.operationId) await api(`operations/${preview.operationId}/cancel`, { method: "POST" }).catch(() => {});
    setPreview(null);
  }
  async function setStatus(status: "conducted" | "cancelled" | "rescheduled") {
    let rescheduledTo: string | undefined;
    if (status === "rescheduled") {
      rescheduledTo = prompt("Moved to which date (and time)? For example 2026-09-12 or 2026-09-12 10:45-11:35")?.trim();
      if (!rescheduledTo) return;
    }
    await run("status", async () => {
      await api("attendance/status", { body: { ...key, status, rescheduledTo } });
      await loadSheet();
      if (status === "cancelled") notify.ok("Class cancelled", "It no longer counts towards percentages.");
      else if (status === "rescheduled") notify.ok("Class rescheduled", `Moved to ${rescheduledTo}. It no longer counts on this date.`);
      else notify.ok("Class restored");
      router.refresh();
    });
  }

  if (!classes.length) {
    return (<><PageHeader title="Attendance" icon={<AppIcon name="attendance" size="lg" />} /><Card><Empty title="No classes to record yet" action={<Link className="text-link" href="/setup">Open Academic Setup</Link>}>
      Add a section, a subject and assign the subject to the section first.</Empty></Card></>);
  }

  const shown = sessions.filter((s) => !filter || s.sectionSubjectId === filter);
  const markedCount = sheet ? Object.values(marks).filter(Boolean).length : 0;

  return (
    <>
      <PageHeader title="Attendance" icon={<AppIcon name="attendance" size="lg" />} description="Record a class, correct a saved one, or read a photo of the attendance sheet." />

      <Card title="Record a class">
        {(() => {
          const rows = (scheduled ?? []).flatMap((p) => p.options.filter((o) => o.sectionSubjectId).map((o) => ({ p, o })));
          const secs = [...new Set(rows.map((r) => r.p.sectionName))].sort();
          const current = rows.find((r) => r.o.sectionSubjectId === cls)?.p.sectionName;
          const sec = secs.includes(secTab) ? secTab : current ?? secs[0];
          const shown = rows.filter((r) => r.p.sectionName === sec);
          return (
            <div className="mb-5 flex flex-col gap-3 border-b border-line pb-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] font-semibold">Timetable for {fmtDate(date)}</p>
                {secs.length > 1 && (
                  <div className="inline-flex rounded-lg border border-line p-0.5" role="tablist" aria-label="Section">
                    {secs.map((n) => (
                      <button key={n} role="tab" aria-selected={n === sec} onClick={() => setSecTab(n)}
                        className={cx("rounded-md px-3 py-1 text-xs font-medium", n === sec ? "bg-ink text-white" : "text-muted hover:text-ink")}>Section {n}</button>
                    ))}
                  </div>
                )}
              </div>
              {scheduled === null ? <p className="text-xs text-muted">Loading the timetable…</p> : !rows.length ? (
                <p className="text-xs text-muted">No timetable classes on this date. Choose the class below.</p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                  {shown.map(({ p, o }) => {
                    const on = entry?.entryId === p.entryId && cls === o.sectionSubjectId;
                    return (
                      <button key={`${p.entryId}${o.subjectCode}`} onClick={() => pick(p, o)} aria-pressed={on}
                        className={cx("flex items-center gap-3 rounded-lg border py-2 pl-2.5 pr-3 text-left text-[13px] transition-colors", on ? "border-ink ring-1 ring-ink" : "border-line hover:bg-side")}>
                        <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: subjectColor(o.subjectCode) }} aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{o.subjectName}{o.group ? <span className="font-normal text-muted"> · {o.group}</span> : null}</span>
                          <span className="num block text-xs text-muted">{p.start}–{p.end}</span>
                        </span>
                        <StatusPill state={o.state} />
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-muted">Pick the class you held. Not listed? Choose it below.</p>
            </div>
          );
        })()}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end">
          <Field label="Class"><Select value={cls} onChange={(e) => { setCls(e.target.value); setEntry(null); setSheet(null); reset(); }}>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select></Field>
          <Field label="Date"><Input type="date" value={date} max={today} onChange={(e) => { setDate(e.target.value); setEntry(null); setSheet(null); reset(); }} /></Field>
          {entry ? (
            <Field label="Timetable period" hint="From the timetable"><div className="flex h-9 items-center justify-between gap-2 rounded-lg border border-line bg-side px-3 text-[13px]"><span className="num">{entry.label}</span>
              <button className="text-xs text-link" onClick={() => { setEntry(null); setSheet(null); reset(); }}>Not this period</button></div></Field>
          ) : (
            <Field label="Period (optional)"><Input value={slot} maxLength={20} placeholder="Only if it met twice, e.g. P3" onChange={(e) => { setSlot(e.target.value); setSheet(null); reset(); }} /></Field>
          )}
          <Button onClick={() => loadSheet()} busy={busy === "sheet"}>Open class</Button>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4" role="tablist" aria-label="Entry method">
          {([["list", "Mark each student", ListChecks], ["text", "Type USNs", Type], ["photo", "Upload sheet photo", Camera]] as const).map(([m, label, Icon]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => { setMode(m); reset(); if (m === "list" && !sheet) void loadSheet(); }}
              className={cx("inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px]", mode === m ? "border-ink bg-ink text-white" : "border-line hover:bg-side")}>
              <Icon className="size-4" aria-hidden />{label}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-col gap-4">
          {error && <Notice tone="bad">{error}</Notice>}

          {mode === "list" && (sheet ? (
            <>
              {sheet.session && sheet.session.status !== "conducted" && <Notice tone="warn">This class is marked as {sheet.session.status}{sheet.session.rescheduledTo ? ` (to ${sheet.session.rescheduledTo})` : ""}. Saving attendance will count it as conducted.</Notice>}
              {sheet.session?.status === "conducted" && <Notice tone="info">This class already has saved attendance. Changes are shown as corrections before saving.</Notice>}
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <Button onClick={() => setMarks(Object.fromEntries(sheet.students.map((s) => [s.id, "present"])))}>All present</Button>
                <Button onClick={() => setMarks(Object.fromEntries(sheet.students.map((s) => [s.id, "absent"])))}>All absent</Button>
                <Button variant="ghost" onClick={() => setMarks(Object.fromEntries(sheet.students.map((s) => [s.id, s.status])))}>Undo changes</Button>
                <span className="num ml-auto text-muted">{markedCount} of {sheet.students.length} marked</span>
              </div>
              {sheet.students.length === 0 ? <Empty title="This section has no active students">Add students in Academic Setup.</Empty> : (
                <div className="overflow-x-auto rounded-[10px] border border-line">
                  <table className="w-full text-[13px]">
                    <thead><tr><th className={th}>USN</th><th className={th}>Name</th><th className={th}>Status</th></tr></thead>
                    <tbody>{sheet.students.map((s) => (
                      <tr key={s.id}>
                        <td className={`${td} num font-medium`}>{s.usn}</td>
                        <td className={td}>{s.name}{s.corrected && <span className="ml-2"><Badge>corrected</Badge></span>}</td>
                        <td className={td}>
                          <div className="inline-flex overflow-hidden rounded-lg border border-line" role="radiogroup" aria-label={`Attendance for ${s.usn}`}>
                            {(["present", "absent"] as const).map((st) => (
                              <button key={st} role="radio" aria-checked={marks[s.id] === st} onClick={() => setMarks((m) => ({ ...m, [s.id]: m[s.id] === st ? null : st }))}
                                className={cx("px-3 py-1 text-xs font-medium", marks[s.id] === st ? (st === "present" ? "bg-ok-bg text-ok" : "bg-bad-bg text-bad") : "text-muted hover:bg-side")}>
                                {st === "present" ? "Present" : "Absent"}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={previewFromList} busy={busy === "preview"} disabled={!sheet.students.length}>Review before saving</Button>
                {sheet.session && (sheet.session.status !== "conducted"
                  ? <Button onClick={() => setStatus("conducted")} busy={busy === "status"}>Restore class</Button>
                  : <Button variant="danger" onClick={() => setStatus("cancelled")} busy={busy === "status"}>Mark class as cancelled</Button>)}
                {!sheet.session && <Button variant="ghost" onClick={() => setStatus("cancelled")} busy={busy === "status"}>Record as cancelled</Button>}
                {sheet.session?.status !== "rescheduled" && <Button variant="ghost" onClick={() => setStatus("rescheduled")} busy={busy === "status"}>Record as rescheduled</Button>}
              </div>
              <p className="text-xs text-muted">Students left unmarked stay unmarked. They are not counted as absent.</p>
            </>
          ) : <p className="text-[13px] text-muted">Choose the class and date, then open it.</p>)}

          {mode === "text" && (
            <>
              {media && <Notice tone="info">Read from your photo. Check every entry against the sheet and correct anything before saving. Nothing is saved until you confirm.</Notice>}
              {media && media.unclear.length > 0 && (
                <div className="rounded-[10px] border border-warn-bg bg-warn-bg/40 p-4">
                  <p className="text-[13px] font-semibold">Needs your decision ({media.unclear.length})</p>
                  <p className="text-xs text-muted">Add each student to Present or Absent, or dismiss the row if it is not a student.</p>
                  <ul className="mt-2 flex flex-col gap-1">{media.unclear.map((u, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 text-[13px]">
                      <span><span className="num font-medium">{u.token || "Unreadable"}</span> <span className="text-muted">· {u.note}</span></span>
                      <button className="rounded p-1 text-muted hover:bg-white" aria-label="Dismiss this row" onClick={() => setMedia({ ...media, unclear: media.unclear.filter((_, j) => j !== i) })}><X className="size-4" /></button>
                    </li>))}
                  </ul>
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field label="Present" hint="Full USNs or the last three digits, separated by commas or new lines"><Textarea value={presentText} onChange={(e) => setPresentText(e.target.value)} placeholder="006, 014, 027" /></Field>
                <Field label="Absent"><Textarea value={absentText} onChange={(e) => setAbsentText(e.target.value)} placeholder="009, 031" /></Field>
              </div>
              <Field label="Students not listed above" className="md:max-w-sm">
                <Select value={unlisted} onChange={(e) => setUnlisted(e.target.value as typeof unlisted)}>
                  <option value="ask">Ask me after the preview</option>
                  <option value="present">Mark them present</option>
                  <option value="absent">Mark them absent</option>
                  <option value="leave">Leave them unmarked</option>
                </Select>
              </Field>
              <div><Button variant="primary" onClick={() => previewFromText()} busy={busy === "preview"}>Review before saving</Button></div>
            </>
          )}

          {mode === "photo" && (
            <div className="flex flex-col gap-3">
              {!visionReady && <Notice tone="warn">Photo reading is not configured on this server (set GEMINI_API_KEY or ANTHROPIC_API_KEY). You can still upload: the photo is kept and you enter the attendance by hand.</Notice>}
              <label className="flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border border-dashed border-line px-6 py-10 text-center hover:bg-side">
                <Camera className="size-6 text-muted" aria-hidden />
                <span className="text-[13px] font-medium">{busy === "photo" ? "Reading the photo…" : "Choose a JPEG, PNG or WebP photo"}</span>
                <span className="text-xs text-muted">Up to 10 MB. The original photo is stored unchanged.</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={!!busy}
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void uploadPhoto(f); }} />
              </label>
            </div>
          )}
        </div>
      </Card>

      {preview && (
        <Card title="Preview · nothing is saved yet">
          <div className="flex flex-col gap-4">
            <p className="text-[13px]"><span className="font-semibold">Section {preview.class.sectionName} · {preview.class.subjectCode} {preview.class.subjectName}</span> · {fmtDate(preview.class.date)}{preview.class.slot && ` (${preview.class.slot})`}</p>
            <div className="num flex flex-wrap gap-2">
              <Badge tone="ok">Present {preview.counts.present}</Badge><Badge tone="bad">Absent {preview.counts.absent}</Badge>
              <Badge>Unmarked {preview.counts.unmarked}</Badge><Badge>of {preview.counts.total}</Badge>
            </div>
            {preview.issues.map((i, n) => <Notice key={n} tone={i.blocking ? "bad" : "warn"}>{i.message}</Notice>)}
            {preview.filledUnlisted && <Notice tone="info">{preview.filledUnlisted.count} unlisted students will be marked {preview.filledUnlisted.status}.</Notice>}
            {preview.needsDecision && (
              <div className="rounded-[10px] border border-line p-4">
                <p className="text-[13px] font-semibold">{preview.needsDecision.unlistedCount} students were not listed. How should they be recorded?</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button onClick={() => { setUnlisted("present"); void previewFromText("present"); }}>Mark them present</Button>
                  <Button onClick={() => { setUnlisted("absent"); void previewFromText("absent"); }}>Mark them absent</Button>
                  <Button onClick={() => { setUnlisted("leave"); void previewFromText("leave"); }}>Leave them unmarked</Button>
                </div>
              </div>
            )}
            {preview.corrections.length > 0 && (
              <div><p className="mb-2 text-[13px] font-semibold">Changes to saved attendance ({preview.corrections.length})</p>
                <ul className="flex flex-col gap-1 text-[13px]">{preview.corrections.map((c) => <li key={c.studentId}><span className="num">{c.usn}</span> {c.name}: {c.from} → <span className="font-semibold">{c.to}</span></li>)}</ul></div>
            )}
            {preview.absent.length > 0 && (
              <div><p className="mb-2 text-[13px] font-semibold">Absent</p>
                <p className="text-[13px] text-ink-2">{preview.absent.map((p) => `${p.usn} ${p.name}`).join(" · ")}</p></div>
            )}
            {preview.unmarked.length > 0 && preview.unmarked.length < preview.counts.total && (
              <div><p className="mb-2 text-[13px] font-semibold">Unmarked</p>
                <p className="text-[13px] text-muted">{preview.unmarked.map((p) => `${p.usn} ${p.name}`).join(" · ")}</p></div>
            )}
            {!preview.canConfirm && !preview.needsDecision && !preview.issues.some((i) => i.blocking) && <Notice tone="info">Nothing would change. The saved attendance already matches.</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={confirm} disabled={!preview.canConfirm} busy={busy === "confirm"}><Check className="size-4" aria-hidden />Confirm and save</Button>
              <Button onClick={discard}>Discard preview</Button>
            </div>
          </div>
        </Card>
      )}

      <Card title="Recorded classes" pad={false} action={
        <Select aria-label="Filter by class" value={filter} onChange={(e) => setFilter(e.target.value)} className="max-w-64">
          <option value="">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>}>
        {shown.length === 0 ? <Empty title="No classes recorded yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr><th className={th}>Date</th><th className={th}>Class</th><th className={`${th} text-right`}>Present</th><th className={`${th} text-right`}>Absent</th><th className={`${th} text-right`}>Unmarked</th><th className={th}>Source</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{shown.map((s) => (
                <tr key={s.id} className="hover:bg-side/60">
                  <td className={`${td} num whitespace-nowrap`}>{fmtDate(s.date)}{s.slot && <span className="text-muted"> · {s.slot}</span>}</td>
                  <td className={td}>Section {s.sectionName} · {s.subjectCode}{s.corrected > 0 && <span className="ml-2"><Badge>{s.corrected} corrected</Badge></span>}</td>
                  {s.status !== "conducted" ? <td className={td} colSpan={3}><Badge tone="warn">{s.status === "rescheduled" ? "Rescheduled" : "Cancelled"}</Badge></td> : <>
                    <td className={`${td} num text-right`}>{s.present}</td><td className={`${td} num text-right`}>{s.absent}</td><td className={`${td} num text-right text-muted`}>{s.unmarked}</td></>}
                  <td className={td}><Badge><SourceLabel source={s.source} /></Badge></td>
                  <td className={`${td} text-right`}>
                    <Button variant="ghost" onClick={() => {
                      setCls(s.sectionSubjectId); setDate(s.date); setSlot(s.slot); setEntry(null); setMode("list");
                      void loadSheet({ sectionSubjectId: s.sectionSubjectId, date: s.date, slot: s.slot || undefined });
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}>View / edit</Button>
                  </td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
