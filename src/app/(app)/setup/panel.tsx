"use client";

import { AppIcon } from "@/components/app-icons";
import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Notice, PageHeader, Select, Textarea, td, th } from "@/components/ui";
import { api } from "@/lib/client";
import { notify } from "@/components/toaster";

type SetupData = {
  years: { id: string; label: string; isCurrent: boolean }[];
  year: { id: string; label: string } | null;
  subjects: { id: string; code: string; name: string }[];
  sections: { id: string; name: string; usnFrom: number | null; usnTo: number | null; students: number; subjects: { id: string; code: string }[] }[];
};
type Row = { usn: string; name: string };
type RosterPreview = { section: { name: string }; add: Row[]; update: (Row & { from: string })[]; unchanged: Row[]; rejected: (Row & { reason: string })[]; sharedSuffixes: { suffix: string; usns: string[] }[]; outOfRange: string[] };

export function SetupPanel({ setup }: { setup: SetupData }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [yearLabel, setYearLabel] = useState("");
  const [sectionName, setSectionName] = useState("");
  const [subject, setSubject] = useState({ code: "", name: "" });
  const [rosterSection, setRosterSection] = useState(setup.sections[0]?.id ?? "");
  const [rosterText, setRosterText] = useState("");
  const [roster, setRoster] = useState<{ rows: Row[]; preview: RosterPreview } | null>(null);

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label);
    try { const msg = await fn(); if (msg) notify.done(msg); router.refresh(); } catch (e) { notify.fail(e); } finally { setBusy(""); }
  }

  const rosterParse = (file?: File) => run("parse", async () => {
    let r;
    if (file) { const form = new FormData(); form.append("file", file); r = await api<{ rows: Row[]; preview: RosterPreview }>(`setup/roster/${rosterSection}/parse`, { form }); }
    else r = await api<{ rows: Row[]; preview: RosterPreview }>(`setup/roster/${rosterSection}/parse`, { body: { text: rosterText } });
    setRoster(r);
  });
  const rosterCommit = () => run("commit", async () => {
    if (!roster) return;
    const r = await api<{ saved: number }>(`setup/roster/${rosterSection}/commit`, { body: { rows: roster.rows } });
    setRoster(null); setRosterText("");
    return `Saved ${r.saved} students to Section ${roster.preview.section.name}.`;
  });

  return (
    <>
      <PageHeader title="Academic Setup" icon={<AppIcon name="setup" size="lg" />} description="Your academic year, sections, subjects and student lists. Everything else builds on these." />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card icon="year" title="Academic year">
          <div className="flex flex-col gap-3">
            {setup.years.length === 0 ? <p className="text-[13px] text-muted">No academic year yet.</p> : (
              <ul className="flex flex-col gap-1">{setup.years.map((y) => (
                <li key={y.id} className="flex items-center justify-between text-[13px]">
                  <span>{y.label}</span>
                  {y.isCurrent ? <Badge tone="ok">Current</Badge> : <Button variant="ghost" busy={busy === `y${y.id}`} onClick={() => run(`y${y.id}`, async () => { await api(`setup/years/${y.id}/current`, { method: "POST" }); return `${y.label} is now the current year.`; })}>Make current</Button>}
                </li>))}
              </ul>
            )}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run("year", async () => { await api("setup/years", { body: { label: yearLabel.trim(), makeCurrent: true } }); setYearLabel(""); return "Academic year added."; }); }}>
              <Input aria-label="New academic year" placeholder="e.g. 2026-27" value={yearLabel} onChange={(e) => setYearLabel(e.target.value)} required maxLength={20} className="flex-1" />
              <Button type="submit" busy={busy === "year"}>Add</Button>
            </form>
          </div>
        </Card>

        <Card icon="sections" title={`Sections${setup.year ? ` · ${setup.year.label}` : ""}`}>
          <div className="flex flex-col gap-3">
            {!setup.year ? <p className="text-[13px] text-muted">Add an academic year first.</p> : <>
              {setup.sections.length === 0 ? <p className="text-[13px] text-muted">No sections yet.</p> : (
                <ul className="flex flex-col gap-1">{setup.sections.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 text-[13px]">
                    <span>Section {s.name} <span className="num text-muted">· {s.students} students{s.usnFrom !== null && ` · USN ${String(s.usnFrom).padStart(3, "0")}–${s.usnTo === null ? "onwards" : String(s.usnTo).padStart(3, "0")}`}</span></span>
                    <span className="flex gap-1">
                    <Button variant="ghost" onClick={() => {
                      const v = prompt("USN suffix range for this section, e.g. 001-065, or 207- for 207 onwards. Leave empty to clear.", s.usnFrom === null ? "" : `${s.usnFrom}-${s.usnTo ?? ""}`);
                      if (v === null) return;
                      const m = v.trim().match(/^(\d{1,3})\s*-\s*(\d{1,3})?$/);
                      if (v.trim() && !m) { notify.warn("Range not saved", "Write the range as 001-065, or 207- for no upper end."); return; }
                      void run(`r${s.id}`, async () => { await api(`setup/sections/${s.id}/range`, { method: "PATCH", body: { usnFrom: m ? Number(m[1]) : null, usnTo: m?.[2] ? Number(m[2]) : null } }); return "USN range saved."; });
                    }}>USN range</Button>
                    <Button variant="ghost" onClick={() => { const name = prompt("New section name", s.name); if (name && name.trim() !== s.name) void run(`s${s.id}`, async () => { await api(`setup/sections/${s.id}`, { method: "PATCH", body: { name: name.trim() } }); return "Section renamed."; }); }}>Rename</Button>
                    </span>
                  </li>))}
                </ul>
              )}
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run("section", async () => { await api("setup/sections", { body: { name: sectionName.trim() } }); setSectionName(""); return "Section added."; }); }}>
                <Input aria-label="New section name" placeholder="Section name" value={sectionName} onChange={(e) => setSectionName(e.target.value)} required maxLength={20} className="flex-1" />
                <Button type="submit" busy={busy === "section"}>Add</Button>
              </form>
            </>}
          </div>
        </Card>

        <Card icon="subjects" title="Subjects">
          <div className="flex flex-col gap-3">
            {setup.subjects.length === 0 ? <p className="text-[13px] text-muted">No subjects yet.</p> : (
              <ul className="flex flex-col gap-1 text-[13px]">{setup.subjects.map((s) => <li key={s.id}><span className="num font-medium">{s.code}</span> {s.name}</li>)}</ul>
            )}
            <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void run("subject", async () => { await api("setup/subjects", { body: { code: subject.code.trim(), name: subject.name.trim() } }); setSubject({ code: "", name: "" }); return "Subject added."; }); }}>
              <div className="flex gap-2">
                <Input aria-label="Subject code" placeholder="Code" value={subject.code} onChange={(e) => setSubject({ ...subject, code: e.target.value })} required maxLength={20} className="w-24 min-w-0" />
                <Input aria-label="Subject name" placeholder="Subject name" value={subject.name} onChange={(e) => setSubject({ ...subject, name: e.target.value })} required maxLength={120} className="min-w-0 flex-1" />
              </div>
              <div><Button type="submit" busy={busy === "subject"}>Add subject</Button></div>
            </form>
          </div>
        </Card>
      </div>

      <Card icon="link" title="Subjects taught in each section" pad={false}>
        {!setup.sections.length || !setup.subjects.length ? <Empty title="Add sections and subjects first" /> : (
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr><th className={th}>Section</th>{setup.subjects.map((s) => <th key={s.id} className={`${th} text-center`}>{s.code}</th>)}</tr></thead>
            <tbody>{setup.sections.map((sec) => (
              <tr key={sec.id}><td className={td}>Section {sec.name}</td>
                {setup.subjects.map((sub) => {
                  const on = sec.subjects.some((x) => x.id === sub.id);
                  return <td key={sub.id} className={`${td} text-center`}>
                    {on ? <Badge tone="ok">Assigned</Badge> : <Button variant="ghost" busy={busy === `a${sec.id}${sub.id}`} aria-label={`Assign ${sub.code} to section ${sec.name}`}
                      onClick={() => run(`a${sec.id}${sub.id}`, async () => { await api("setup/assignments", { body: { sectionId: sec.id, subjectId: sub.id } }); return `${sub.code} assigned to Section ${sec.name}.`; })}>Assign</Button>}
                  </td>;
                })}
              </tr>))}
            </tbody></table></div>
        )}
      </Card>

      <Card icon="students" title="Student list">
        {!setup.sections.length ? <p className="text-[13px] text-muted">Add a section first.</p> : (
          <div className="flex flex-col gap-4">
            <Field label="Section" className="max-w-xs"><Select value={rosterSection} onChange={(e) => { setRosterSection(e.target.value); setRoster(null); }}>
              {setup.sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}</Select></Field>
            <Field label="Paste students" hint="One per line: USN, then name. Commas or tabs work. A header line with “USN” is skipped.">
              <Textarea value={rosterText} onChange={(e) => setRosterText(e.target.value)} className="min-h-32" placeholder={"USN, Name"} />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => rosterParse()} busy={busy === "parse"} disabled={!rosterText.trim()}>Check list</Button>
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-line px-3.5 text-[13px] font-medium hover:bg-side">
                <Upload className="size-4" aria-hidden />Upload .xlsx or .csv
                <input type="file" accept=".xlsx,.csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void rosterParse(f); }} />
              </label>
              <span className="text-xs text-muted">Excel files need “USN” and “Name” headers in the first row.</span>
            </div>
            {roster && (
              <div className="flex flex-col gap-3 rounded-[10px] border border-line p-4 text-[13px]">
                <p className="font-semibold">Preview for Section {roster.preview.section.name} · nothing is saved yet</p>
                <div className="num flex flex-wrap gap-2">
                  <Badge tone="ok">New {roster.preview.add.length}</Badge><Badge tone="info">Updated {roster.preview.update.length}</Badge>
                  <Badge>Unchanged {roster.preview.unchanged.length}</Badge>{roster.preview.rejected.length > 0 && <Badge tone="bad">Rejected {roster.preview.rejected.length}</Badge>}
                </div>
                {roster.preview.rejected.length > 0 && <Notice tone="bad"><ul className="list-disc pl-4">{roster.preview.rejected.map((r, i) => <li key={i}>{r.usn || "(blank)"} {r.name}: {r.reason}</li>)}</ul></Notice>}
                {roster.preview.sharedSuffixes.length > 0 && <Notice tone="warn">These students share the same last three digits, so they must be entered with the full USN: {roster.preview.sharedSuffixes.map((g) => g.usns.join(" / ")).join("; ")}</Notice>}
                {roster.preview.outOfRange.length > 0 && <Notice tone="warn">These USNs fall outside Section {roster.preview.section.name}'s USN range. Check they belong to this section before saving: {roster.preview.outOfRange.join(", ")}</Notice>}
                {roster.preview.update.length > 0 && <ul>{roster.preview.update.map((r) => <li key={r.usn}><span className="num">{r.usn}</span>: {r.from} → {r.name}</li>)}</ul>}
                <div className="flex gap-2">
                  <Button variant="primary" onClick={rosterCommit} busy={busy === "commit"} disabled={!roster.preview.add.length && !roster.preview.update.length}>Save students</Button>
                  <Button onClick={() => setRoster(null)}>Discard</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </>
  );
}
