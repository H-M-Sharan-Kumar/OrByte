'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useMe } from '@/components/app-shell';
import { Alert, Button } from '@/components/ui';
import { ApiError, api, post } from '@/lib/api';
import { dateTimeIn } from '@/lib/dates';

type Assessment = {
  id: string;
  name: string;
  type: string;
  maxMarks: number;
  passMarks: number | null;
  decimalPlaces: number;
  status: 'DRAFT' | 'SUBMITTED';
  revision: number;
  correctableUntil: string | null;
  correctable: boolean;
  allocation: { subject: { code: string; name: string }; group: string };
};
type Row = { id: string; usn: string; name: string; markId: string | null; marks: number | null; absent: boolean; version: number | null };
type Grid = { assessment: Assessment; students: Row[] };
type Analytics = { students: number; entered: number; absent: number; average: number | null; median: number | null; min: number | null; max: number | null; belowPass: { id: string; usn: string; name: string; marks: number }[] | null };
type Edit = { value: string; absent: boolean };

const secondary = 'inline-flex h-11 items-center rounded-control border border-grey-300 bg-white px-4 font-semibold hover:bg-grey-100 disabled:opacity-50';
const input = 'h-10 w-24 rounded-control border border-grey-300 bg-white px-2 text-right tabular';
const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const toEdits = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.id, { value: r.marks === null ? '' : String(r.marks), absent: r.absent }]));
const shown = (r: { marks: number | null; absent: boolean }) => (r.absent ? 'Absent' : r.marks === null ? '—' : String(r.marks));

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-card border border-grey-200 bg-white p-4">
      <dt className="text-sm text-graphite">{label}</dt>
      <dd className="tabular mt-1 text-2xl font-semibold">{value}</dd>
    </div>
  );
}

/** Draft: edit every student, paste from a sheet, save, then submit. */
function DraftEditor({ grid, onSaved }: { grid: Grid; onSaved: (g: Grid) => void }) {
  const a = grid.assessment;
  const [edits, setEdits] = useState<Record<string, Edit>>(() => toEdits(grid.students));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  const [pasteErrors, setPasteErrors] = useState<{ line: number; text: string; message: string }[]>([]);
  const [confirming, setConfirming] = useState(false);

  const set = (id: string, e: Partial<Edit>) => {
    setEdits((all) => ({ ...all, [id]: { ...all[id], ...e } }));
    setDirty(true);
    setNotice(null);
  };
  const missing = grid.students.filter((s) => !edits[s.id].absent && edits[s.id].value.trim() === '').length;

  async function save() {
    const entries = [];
    for (const s of grid.students) {
      const e = edits[s.id];
      const v = e.value.trim();
      if (!e.absent && v !== '' && !/^\d+(\.\d+)?$/.test(v)) return setError(`${s.usn}: "${v}" is not a mark.`);
      entries.push({ studentId: s.id, marks: e.absent || v === '' ? null : Number(v), absent: e.absent });
    }
    setBusy(true);
    setError(null);
    try {
      const g = await api<Grid>(`/assessments/${a.id}/marks/draft`, { method: 'PUT', body: JSON.stringify({ revision: a.revision, entries }) });
      setDirty(false);
      setNotice('Draft saved.');
      onSaved(g);
    } catch (e) {
      setError(message(e, 'Could not save the marks.'));
    } finally {
      setBusy(false);
    }
  }

  async function checkPaste() {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ rows: { studentId: string; marks: number | null; absent: boolean }[]; errors: typeof pasteErrors }>(`/assessments/${a.id}/marks/import`, { text: paste });
      setPasteErrors(r.errors);
      if (r.rows.length) {
        setEdits((all) => ({ ...all, ...Object.fromEntries(r.rows.map((x) => [x.studentId, { value: x.marks === null ? '' : String(x.marks), absent: x.absent }])) }));
        setDirty(true);
      }
      setNotice(`${r.rows.length} ${r.rows.length === 1 ? 'mark' : 'marks'} filled in below${r.errors.length ? `; ${r.errors.length} ${r.errors.length === 1 ? 'line needs' : 'lines need'} fixing` : ''}. Save the draft to keep them.`);
      if (!r.errors.length) setPaste('');
    } catch (e) {
      setError(message(e, 'Could not read the pasted marks.'));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await post<Grid>(`/assessments/${a.id}/marks/submit`, { revision: a.revision, confirmation: true }));
    } catch (e) {
      setError(message(e, 'Could not submit the marks.'));
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-8">
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      <details className="rounded-card border border-grey-200 bg-white p-5">
        <summary className="cursor-pointer font-semibold">Paste marks from a spreadsheet</summary>
        <div className="mt-4 grid gap-3">
          <label htmlFor="paste" className="text-sm text-graphite">
            One student per line: the USN or its last 3 characters, then the mark. Write AB for absent, e.g. <span className="tabular">021 18</span> or{' '}
            <span className="tabular">021 AB</span>.
          </label>
          <textarea id="paste" rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} className="tabular rounded-control border border-grey-300 bg-white p-3" />
          {pasteErrors.length > 0 && (
            <ul className="grid gap-1 text-sm" aria-label="Lines to fix">
              {pasteErrors.map((p) => (
                <li key={p.line}>
                  Line {p.line} (<span className="tabular">{p.text}</span>): {p.message}
                </li>
              ))}
            </ul>
          )}
          <div>
            <button type="button" className={secondary} onClick={checkPaste} disabled={busy || !paste.trim()}>
              Fill in the grid
            </button>
          </div>
        </div>
      </details>

      <div className="overflow-x-auto rounded-card border border-grey-200 bg-white">
        <table className="w-full text-left">
          <thead className="bg-grey-150 text-sm">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                USN
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Marks (out of {a.maxMarks})
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Absent
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-grey-200">
            {grid.students.map((s) => {
              const e = edits[s.id];
              return (
                <tr key={s.id}>
                  <td className="tabular px-4 py-2 font-medium">{s.usn}</td>
                  <td className="px-4 py-2">{s.name}</td>
                  <td className="px-4 py-2 text-right">
                    <input
                      aria-label={`Marks for ${s.usn} ${s.name}`}
                      inputMode="decimal"
                      value={e.value}
                      disabled={e.absent}
                      onChange={(ev) => set(s.id, { value: ev.target.value })}
                      className={`${input} disabled:bg-grey-100`}
                    />
                  </td>
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Absent: ${s.usn} ${s.name}`}
                      checked={e.absent}
                      onChange={(ev) => set(s.id, { absent: ev.target.checked, value: ev.target.checked ? '' : e.value })}
                      className="size-5 accent-orange"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={busy || !dirty}>
          {busy ? 'Saving…' : 'Save draft'}
        </Button>
        {!confirming ? (
          <button type="button" className={secondary} onClick={() => setConfirming(true)} disabled={busy || dirty || missing > 0}>
            Submit marks
          </button>
        ) : (
          <div role="group" aria-label="Confirm submission" className="flex flex-wrap items-center gap-3 rounded-card border border-grey-200 bg-ice px-4 py-3">
            <span>Submit marks for all {grid.students.length} students? After this, each change needs a reason.</span>
            <Button onClick={submit} disabled={busy}>
              Yes, submit
            </Button>
            <button type="button" className={secondary} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        )}
        <p className="text-sm text-graphite">
          {dirty ? 'You have unsaved changes.' : missing > 0 ? `${missing} ${missing === 1 ? 'student has' : 'students have'} no mark yet.` : 'Every student has a mark or is absent.'}
        </p>
      </div>
    </div>
  );
}

function Correction({ row, max, onDone }: { row: Row; max: number; onDone: (msg: string) => void }) {
  const [value, setValue] = useState(row.marks === null ? '' : String(row.marks));
  const [absent, setAbsent] = useState(row.absent);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '');
    if (!absent && !/^\d+(\.\d+)?$/.test(value.trim())) return setError('Enter a mark, or tick absent.');
    setBusy(true);
    setError(null);
    try {
      await api(`/marks/${row.markId}`, { method: 'PATCH', body: JSON.stringify({ marks: absent ? null : Number(value), absent, version: row.version, reason }) });
      onDone(`${row.usn} changed from ${shown(row)} to ${absent ? 'Absent' : value}.`);
    } catch (err) {
      setError(message(err, 'Could not save the correction.'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-3 bg-grey-100 px-4 py-4">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1 text-sm font-medium">
          New mark (out of {max})
          <input inputMode="decimal" value={value} disabled={absent} onChange={(e) => setValue(e.target.value)} className={`${input} disabled:bg-grey-150`} />
        </label>
        <label className="flex h-10 items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} className="size-5 accent-orange" />
          Absent
        </label>
        <label className="grid min-w-64 flex-1 gap-1 text-sm font-medium">
          Reason
          <input name="reason" required minLength={5} maxLength={500} placeholder="e.g. Recounted the script" className="h-10 rounded-control border border-grey-300 bg-white px-3 font-normal" />
        </label>
        <Button type="submit" disabled={busy}>
          Save correction
        </Button>
      </div>
    </form>
  );
}

/** Submitted: read-only marks, server statistics, one-student corrections inside the window. */
function Submitted({ grid, reload }: { grid: Grid; reload: () => void }) {
  const me = useMe();
  const a = grid.assessment;
  const [stats, setStats] = useState<Analytics | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api<Analytics>(`/assessments/${a.id}/analytics`).then(setStats, () => undefined); // statistics are extra; the marks still show without them
  }, [a.id, grid]);
  const below = new Set(stats?.belowPass?.map((s) => s.id));

  return (
    <div className="grid gap-8">
      {notice && <Alert tone="info">{notice}</Alert>}
      <p className="text-graphite">
        Submitted.{' '}
        {a.correctable && a.correctableUntil
          ? `You can correct individual marks, with a reason, until ${dateTimeIn(a.correctableUntil, me.user.institution.timezone)}.`
          : 'The correction window has closed. Ask an operator to reopen it.'}
      </p>
      {stats && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Average" value={stats.average ?? '—'} />
          <Stat label="Median" value={stats.median ?? '—'} />
          <Stat label="Highest / lowest" value={stats.max === null ? '—' : `${stats.max} / ${stats.min}`} />
          <Stat label={stats.belowPass ? `Below pass (${a.passMarks})` : 'Absent'} value={stats.belowPass ? stats.belowPass.length : stats.absent} />
        </dl>
      )}
      <div className="overflow-x-auto rounded-card border border-grey-200 bg-white">
        <table className="w-full text-left">
          <thead className="bg-grey-150 text-sm">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                USN
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Marks (out of {a.maxMarks})
              </th>
              <th scope="col" className="px-4 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {grid.students.map((s) => (
            <tbody key={s.id} className="border-t border-grey-200">
              <tr>
                <td className="tabular px-4 py-2 font-medium">{s.usn}</td>
                <td className="px-4 py-2">
                  {s.name}
                  {below.has(s.id) && <span className="ml-2 rounded-control bg-orange px-2 py-0.5 text-xs font-semibold text-ink">Below pass</span>}
                </td>
                <td className="tabular px-4 py-2 text-right font-semibold">{shown(s)}</td>
                <td className="px-4 py-2 text-right">
                  {a.correctable && s.markId && (
                    <button type="button" className="text-sm font-semibold text-steel underline underline-offset-4" onClick={() => setEditing(editing === s.id ? null : s.id)} aria-expanded={editing === s.id} aria-label={`${editing === s.id ? 'Close correction for' : 'Correct'} ${s.usn} ${s.name}`}>
                      {editing === s.id ? 'Close' : 'Correct'}
                    </button>
                  )}
                </td>
              </tr>
              {editing === s.id && (
                <tr>
                  <td colSpan={4} className="p-0">
                    <Correction
                      row={s}
                      max={a.maxMarks}
                      onDone={(msg) => {
                        setEditing(null);
                        setNotice(msg);
                        reload();
                      }}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}

export default function AssessmentPage() {
  const { assessmentId } = useParams<{ assessmentId: string }>();
  const [grid, setGrid] = useState<Grid | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Grid>(`/assessments/${assessmentId}/marks`)
      .then((g) => {
        setGrid(g);
        setError(null);
      })
      .catch((e) => setError(message(e, 'Could not load these marks.')));
  }, [assessmentId]);
  useEffect(load, [load]);

  const a = grid?.assessment;
  return (
    <div className="grid gap-8">
      <Link href="/marks" className="text-sm font-medium text-steel underline underline-offset-4">
        ← Marks
      </Link>
      {error && <Alert>{error}</Alert>}
      {!grid && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {grid && a && (
        <>
          <header>
            <p className="text-graphite">
              {a.allocation.subject.code} · {a.allocation.subject.name} · {a.allocation.group}
            </p>
            <h1 className="mt-1 text-4xl font-semibold tracking-tight text-navy">{a.name}</h1>
            <p className="mt-1 text-graphite">
              Out of {a.maxMarks}
              {a.passMarks !== null && ` · pass mark ${a.passMarks}`}
              {a.decimalPlaces > 0 && ` · up to ${a.decimalPlaces} decimal place${a.decimalPlaces === 1 ? '' : 's'}`}
            </p>
          </header>
          {a.status === 'DRAFT' ? <DraftEditor grid={grid} onSaved={setGrid} /> : <Submitted grid={grid} reload={load} />}
        </>
      )}
    </div>
  );
}
