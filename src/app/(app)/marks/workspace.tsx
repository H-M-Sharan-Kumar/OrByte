"use client";

import { AppIcon } from "@/components/app-icons";
import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Notice, PageHeader, Select, Textarea, cx, td, th } from "@/components/ui";
import { api, fmtDate } from "@/lib/client";
import { notify } from "@/components/toaster";
import { CATEGORY_OPTIONS } from "@/lib/labels";

type ClassOpt = { id: string; label: string };
type Assessment = { id: string; category: string; name: string; maxMarks: number; date: string | null; sectionSubjectId: string; sectionName: string; subjectCode: string; entered: number; rosterSize: number };
type SheetRow = { id: string; usn: string; name: string; score: number | null; corrected: boolean };
type Sheet = { assessment: { id: string; name: string; maxMarks: number; date: string | null }; students: SheetRow[] };
type Row = { studentId: string; usn: string; name: string; score: number; before: number | null };
type Preview = {
  operationId: string | null; canConfirm: boolean; assessment: { name: string; maxMarks: number }; accepted: Row[]; unchanged: number;
  corrections: Row[]; rejected: { token: string; score: string; message: string }[]; missingAfterSave: number; rosterSize: number;
};

export function MarksWorkspace({ classes, assessments }: { classes: ClassOpt[]; assessments: Assessment[] }) {
  const router = useRouter();
  const [cls, setCls] = useState(classes[0]?.id ?? "");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ category: "ia1", name: "", maxMarks: "", date: "" });
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"table" | "text">("table");
  const [text, setText] = useState("");
  const [maxEdit, setMaxEdit] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try { await fn(); } catch (e) { notify.fail(e); } finally { setBusy(""); }
  }
  const open = (id: string) => run("open", async () => {
    setPreview(null);
    const s = await api<Sheet>(`marks/assessments/${id}`);
    setSheet(s); setMaxEdit(String(s.assessment.maxMarks));
    setInputs(Object.fromEntries(s.students.map((r) => [r.id, r.score === null ? "" : String(r.score)])));
  });

  const create = () => run("create", async () => {
    const a = await api<{ id: string }>("marks/assessments", { body: {
      sectionSubjectId: cls, category: form.category, name: form.name.trim() || undefined, maxMarks: Number(form.maxMarks), date: form.date || null,
    } });
    notify.ok("Assessment created");
    setCreating(false); setForm({ category: "ia1", name: "", maxMarks: "", date: "" });
    router.refresh();
    await open(a.id);
  });

  const reviewTable = () => run("preview", async () => {
    if (!sheet) return;
    const rows = sheet.students.filter((s) => inputs[s.id]?.trim() && inputs[s.id].trim() !== (s.score === null ? "" : String(s.score)))
      .map((s) => ({ token: s.usn, score: inputs[s.id].trim() }));
    setPreview(await api<Preview>("marks/preview", { body: { assessmentId: sheet.assessment.id, rows } }));
  });
  const reviewText = () => run("preview", async () => {
    if (!sheet) return;
    setPreview(await api<Preview>("marks/preview", { body: { assessmentId: sheet.assessment.id, text } }));
  });
  const confirm = () => run("confirm", async () => {
    if (!preview?.operationId || !sheet) return;
    const r = await api<{ saved: number; corrected: number }>(`operations/${preview.operationId}/confirm`, { method: "POST" });
    notify.ok("Marks saved", `${r.saved} saved${r.corrected ? `, ${r.corrected} corrected` : ""}.`);
    setPreview(null); setText("");
    router.refresh();
    await open(sheet.assessment.id);
  });
  const saveMax = () => run("max", async () => {
    if (!sheet) return;
    await api(`marks/assessments/${sheet.assessment.id}`, { method: "PATCH", body: { maxMarks: Number(maxEdit) } });
    notify.ok("Maximum marks updated");
    router.refresh();
    await open(sheet.assessment.id);
  });

  if (!classes.length) {
    return (<><PageHeader title="Academic Marks" icon={<AppIcon name="marks" size="lg" />} /><Card><Empty title="No classes yet" action={<Link className="text-link" href="/setup">Open Academic Setup</Link>}>
      Assign subjects to sections before entering marks.</Empty></Card></>);
  }
  const mine = assessments.filter((a) => a.sectionSubjectId === cls);

  return (
    <>
      <PageHeader title="Academic Marks" icon={<AppIcon name="marks" size="lg" />} description="Internal assessments, assignments, practicals and semester examination marks." />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[340px_1fr]">
        <Card icon="marks" title="Assessments" action={<Button variant="ghost" onClick={() => setCreating((c) => !c)}><Plus className="size-4" aria-hidden />New</Button>}>
          <div className="flex flex-col gap-4">
            <Field label="Class"><Select value={cls} onChange={(e) => { setCls(e.target.value); setSheet(null); setPreview(null); }}>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select></Field>
            {creating && (
              <form className="flex flex-col gap-3 rounded-[10px] border border-line p-4" onSubmit={(e) => { e.preventDefault(); void create(); }}>
                <Field label="Category"><Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATEGORY_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
                <Field label="Name (optional)" hint="Defaults to the category name. Must be unique for this class."><Input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
                <Field label="Maximum marks"><Input type="number" min="0.5" step="0.5" required value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: e.target.value })} /></Field>
                <Field label="Date (optional)"><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
                <div className="flex gap-2"><Button variant="primary" type="submit" busy={busy === "create"}>Create</Button><Button type="button" onClick={() => setCreating(false)}>Cancel</Button></div>
              </form>
            )}
            {mine.length === 0 ? <p className="text-[13px] text-muted">No assessments for this class yet.</p> : (
              <ul className="flex flex-col gap-1">{mine.map((a) => (
                <li key={a.id}>
                  <button onClick={() => open(a.id)} className={cx("w-full rounded-lg px-3 py-2.5 text-left hover:bg-side", sheet?.assessment.id === a.id && "bg-side")}>
                    <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-semibold">{a.name}</span><span className="num text-xs text-muted">out of {a.maxMarks}</span></div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 rounded-full bg-line"><div className="h-1.5 rounded-full bg-link" style={{ width: `${a.rosterSize ? Math.min(100, (a.entered / a.rosterSize) * 100) : 0}%` }} /></div>
                      <span className="num text-xs text-muted">{a.entered}/{a.rosterSize}</span>
                    </div>
                  </button>
                </li>))}
              </ul>
            )}
          </div>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          {!sheet ? <Card><Empty title="Choose an assessment">Select one on the left, or create a new one.</Empty></Card> : (
            <Card icon="edit" title={`${sheet.assessment.name} · out of ${sheet.assessment.maxMarks}${sheet.assessment.date ? ` · ${fmtDate(sheet.assessment.date)}` : ""}`}>
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Maximum marks"><Input type="number" min="0.5" step="0.5" value={maxEdit} onChange={(e) => setMaxEdit(e.target.value)} className="w-28" /></Field>
                  <Button onClick={saveMax} busy={busy === "max"} disabled={Number(maxEdit) === sheet.assessment.maxMarks}>Update maximum</Button>
                  <div className="ml-auto flex gap-2" role="tablist" aria-label="Entry method">
                    {(["table", "text"] as const).map((m) => (
                      <button key={m} role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setPreview(null); }}
                        className={cx("rounded-lg border px-3 py-1.5 text-[13px]", mode === m ? "border-ink bg-ink text-white" : "border-line hover:bg-side")}>
                        {m === "table" ? "Enter per student" : "Paste a list"}
                      </button>))}
                  </div>
                </div>
                {mode === "table" ? (
                  sheet.students.length === 0 ? <Empty title="This section has no active students" /> : (
                    <>
                      <div className="overflow-x-auto rounded-[10px] border border-line">
                        <table className="w-full text-[13px]">
                          <thead><tr><th className={th}>USN</th><th className={th}>Name</th><th className={th}>Score</th></tr></thead>
                          <tbody>{sheet.students.map((s) => (
                            <tr key={s.id}>
                              <td className={`${td} num font-medium`}>{s.usn}</td>
                              <td className={td}>{s.name}{s.corrected && <span className="ml-2"><Badge>corrected</Badge></span>}</td>
                              <td className={td}><Input aria-label={`Score for ${s.usn}`} inputMode="decimal" className="num w-24" value={inputs[s.id] ?? ""}
                                onChange={(e) => setInputs((v) => ({ ...v, [s.id]: e.target.value }))} placeholder="—" /></td>
                            </tr>))}
                          </tbody>
                        </table>
                      </div>
                      <div><Button variant="primary" onClick={reviewTable} busy={busy === "preview"}>Review before saving</Button></div>
                      <p className="text-xs text-muted">Only changed scores are sent. A blank score is not saved as zero.</p>
                    </>
                  )
                ) : (
                  <>
                    <Field label="One student per line" hint='Last three digits or full USN, then the score: "006 - 18" or "3BR25AI006 18"'>
                      <Textarea value={text} onChange={(e) => setText(e.target.value)} className="min-h-40" placeholder={"006 - 18\n014 - 20"} />
                    </Field>
                    <div><Button variant="primary" onClick={reviewText} busy={busy === "preview"} disabled={!text.trim()}>Review before saving</Button></div>
                  </>
                )}
              </div>
            </Card>
          )}

          {preview && (
            <Card icon="preview" title="Preview · nothing is saved yet">
              <div className="flex flex-col gap-4 text-[13px]">
                <div className="num flex flex-wrap gap-2">
                  <Badge tone="ok">To save {preview.accepted.length - preview.unchanged}</Badge>
                  {preview.unchanged > 0 && <Badge>Unchanged {preview.unchanged}</Badge>}
                  {preview.rejected.length > 0 && <Badge tone="bad">Rejected {preview.rejected.length}</Badge>}
                  <Badge>Missing after save {preview.missingAfterSave} of {preview.rosterSize}</Badge>
                </div>
                {preview.rejected.length > 0 && (
                  <Notice tone="bad"><p className="font-semibold">These rows will not be saved:</p>
                    <ul className="mt-1 list-disc pl-4">{preview.rejected.map((r, i) => <li key={i}>{r.token} {r.score}: {r.message}</li>)}</ul></Notice>
                )}
                {preview.corrections.length > 0 && (
                  <div><p className="mb-1 font-semibold">Corrections</p>
                    <ul>{preview.corrections.map((c) => <li key={c.studentId}><span className="num">{c.usn}</span> {c.name}: {c.before} → <span className="font-semibold">{c.score}</span></li>)}</ul></div>
                )}
                {preview.accepted.filter((r) => r.before === null).length > 0 && (
                  <div><p className="mb-1 font-semibold">New marks</p>
                    <p className="num text-ink-2">{preview.accepted.filter((r) => r.before === null).map((r) => `${r.usn} ${r.score}`).join(" · ")}</p></div>
                )}
                {!preview.canConfirm && <Notice tone="info">There is nothing new to save.</Notice>}
                <div className="flex gap-2">
                  <Button variant="primary" onClick={confirm} disabled={!preview.canConfirm} busy={busy === "confirm"}><Check className="size-4" aria-hidden />Confirm and save</Button>
                  <Button onClick={() => { if (preview.operationId) void api(`operations/${preview.operationId}/cancel`, { method: "POST" }).catch(() => {}); setPreview(null); }}>Discard preview</Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
