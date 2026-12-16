'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button } from '@/components/ui';
import { ApiError, api, post } from '@/lib/api';
import { useMe } from '@/components/app-shell';
import { TopicsTaught } from '@/components/topics-taught';
import { dateTimeIn, longDate } from '@/lib/dates';

type Status = 'PRESENT' | 'ABSENT';
type Session = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  kind: 'SCHEDULED' | 'EXTRA';
  status: 'SCHEDULED' | 'CANCELLED';
  subject: { code: string; name: string };
  group: { name: string };
};
type RosterStudent = { id: string; usn: string; name: string };
type AttendanceRecord = { id: string; studentId: string; usn: string; name: string; status: Status; version: number };
type Attendance = {
  submitted: boolean;
  submission: { correctableUntil: string | null; correctable: boolean } | null;
  summary: Summary;
  records: AttendanceRecord[];
};
type Summary = { total: number; present: number; absent: number };
type Preview = {
  previewId: string | null;
  summary: Summary;
  students: { studentId: string; usn: string; name: string; status: Status }[];
  unmatchedSuffixes: string[];
  duplicateSuffixes: string[];
  ambiguousSuffixes: string[];
  invalidTokens: string[];
  errors: string[];
};

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const secondary = 'inline-flex h-11 items-center justify-center rounded-control border border-grey-300 bg-white px-5 font-semibold hover:bg-grey-100';

/** Present/Absent always as words with a marker; absent is orange, never red (FRONTEND_DECISIONS §2). */
function StatusLabel({ status }: { status: Status }) {
  return (
    <span className={`inline-flex items-center gap-2 text-sm ${status === 'ABSENT' ? 'font-semibold' : 'text-graphite'}`}>
      <span aria-hidden className={`size-2 rounded-full ${status === 'ABSENT' ? 'bg-orange' : 'bg-mist'}`} />
      {status === 'ABSENT' ? 'Absent' : 'Present'}
    </span>
  );
}

function SummaryRow({ summary }: { summary: Summary }) {
  return (
    <dl className="grid grid-cols-3 gap-3">
      {(
        [
          ['Students', summary.total],
          ['Present', summary.present],
          ['Absent', summary.absent],
        ] as const
      ).map(([label, n]) => (
        <div key={label} className="rounded-card border border-grey-200 bg-white p-4">
          <dt className="text-sm text-graphite">{label}</dt>
          <dd className="tabular text-3xl font-semibold">{n}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function SessionAttendancePage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [session, setSession] = useState<Session | null>(null);
  const [attendance, setAttendance] = useState<Attendance | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<Session>(`/class-sessions/${sessionId}`), api<Attendance>(`/class-sessions/${sessionId}/attendance`)])
      .then(([s, a]) => {
        setSession(s);
        setAttendance(a);
      })
      .catch((e) => setError(errorText(e, 'Could not load this class.')));
  }, [sessionId]);

  return (
    <div className="grid gap-8">
      <Link href="/attendance" className="text-sm font-medium text-steel underline underline-offset-4">
        ← Attendance
      </Link>
      {error && <Alert>{error}</Alert>}
      {!error && (!session || !attendance) && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {session && attendance && (
        <>
          <header>
            <p className="text-graphite">
              {longDate(session.date)} · <span className="tabular">{session.startTime}–{session.endTime}</span>
              {session.kind === 'EXTRA' && ' · Extra class'}
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-navy sm:text-4xl">{session.subject.name}</h1>
            <p className="mt-1 text-graphite">
              {session.subject.code} · {session.group.name}
            </p>
          </header>
          {session.status === 'CANCELLED' ? (
            <Alert tone="info">This class was cancelled, so it has no attendance.</Alert>
          ) : attendance.submitted ? (
            <Submitted attendance={attendance} onChange={setAttendance} />
          ) : (
            <TakeAttendance sessionId={session.id} onSubmitted={setAttendance} />
          )}
          {session.status !== 'CANCELLED' && <TopicsTaught sessionId={session.id} />}
        </>
      )}
    </div>
  );
}

function TakeAttendance({ sessionId, onSubmitted }: { sessionId: string; onSubmitted: (a: Attendance) => void }) {
  const [method, setMethod] = useState<'list' | 'roster'>('list');
  const [mode, setMode] = useState<'ABSENT' | 'PRESENT'>('ABSENT');
  const [text, setText] = useState('');
  const [roster, setRoster] = useState<RosterStudent[] | null>(null);
  const [absent, setAbsent] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<(Preview & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ students: RosterStudent[] }>(`/class-sessions/${sessionId}/roster`)
      .then((r) => setRoster(r.students))
      .catch((e) => setError(errorText(e, 'Could not load the class roster.')));
  }, [sessionId]);

  async function runPreview(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body =
        method === 'list'
          ? { mode, text } // a typed "ABSENT:"/"PRESENT:" header is fine; the API flags one that contradicts the choice
          : { statuses: roster!.map((s) => ({ studentId: s.id, status: absent.has(s.id) ? 'ABSENT' : 'PRESENT' })) };
      const p = await post<Preview>(`/class-sessions/${sessionId}/attendance/preview`, body);
      // One idempotency key per preview, so a retried confirm cannot submit twice.
      setPreview({ ...p, key: crypto.randomUUID() });
    } catch (err) {
      setError(errorText(err, 'Could not check this attendance. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview?.previewId) return;
    setError(null);
    setBusy(true);
    try {
      onSubmitted(
        await post<Attendance>(`/class-sessions/${sessionId}/attendance/confirm`, { previewId: preview.previewId, idempotencyKey: preview.key, confirmation: true }),
      );
    } catch (err) {
      setError(errorText(err, 'Could not submit. Your attendance is not saved yet; try again.'));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  if (preview?.previewId)
    return (
      <section aria-labelledby="check-heading" className="grid gap-6">
        <div>
          <h2 id="check-heading" className="text-xl font-semibold">
            Check before submitting
          </h2>
          <p className="mt-1 text-graphite">Nothing is saved until you submit.</p>
        </div>
        {error && <Alert>{error}</Alert>}
        <SummaryRow summary={preview.summary} />
        <StudentTable rows={preview.students.filter((s) => s.status === 'ABSENT')} empty="Everyone is present." caption="Absent students" />
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={confirm} disabled={busy}>
            {busy ? 'Submitting…' : `Submit attendance (${preview.summary.absent} absent)`}
          </Button>
          <button type="button" className={secondary} onClick={() => setPreview(null)} disabled={busy}>
            Edit
          </button>
        </div>
      </section>
    );

  const issues = preview && [
    ...preview.errors,
    ...(preview.unmatchedSuffixes.length ? [`Not in this class: ${preview.unmatchedSuffixes.join(', ')}`] : []),
    ...(preview.duplicateSuffixes.length ? [`Listed more than once: ${preview.duplicateSuffixes.join(', ')}`] : []),
    ...(preview.ambiguousSuffixes.length ? [`More than one student ends in ${preview.ambiguousSuffixes.join(', ')}. Type the full USN instead.`] : []),
    ...(preview.invalidTokens.length ? [`Not a USN: ${preview.invalidTokens.join(', ')}`] : []),
  ];

  return (
    <form onSubmit={runPreview} className="grid gap-6">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2 text-sm font-medium">How do you want to enter it?</legend>
        {(
          [
            ['list', 'Type a list'],
            ['roster', 'Tick the roster'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className={`cursor-pointer rounded-control border px-4 py-2 font-medium has-focus-visible:outline-2 has-focus-visible:outline-steel ${method === value ? 'border-orange bg-orange/10' : 'border-grey-300 bg-white'}`}>
            <input type="radio" name="method" value={value} checked={method === value} onChange={() => setMethod(value)} className="sr-only" />
            {label}
          </label>
        ))}
      </fieldset>

      {error && <Alert>{error}</Alert>}
      {issues && issues.length > 0 && (
        <Alert>
          <p className="font-semibold">Fix these before submitting:</p>
          <ul className="mt-1 list-disc pl-5">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </Alert>
      )}

      {method === 'list' ? (
        <div className="grid gap-4">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">I am listing</legend>
            {(
              [
                ['ABSENT', 'Absent students (everyone else is present)'],
                ['PRESENT', 'Present students (everyone else is absent)'],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="size-4 accent-orange" />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-1.5">
            <label htmlFor="usns" className="text-sm font-medium">
              USNs
            </label>
            <textarea
              id="usns"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              required
              placeholder="006, 012, 019"
              aria-describedby="usns-hint"
              className="tabular rounded-control border border-grey-300 bg-white p-3 text-lg placeholder:text-grey-400"
            />
            <p id="usns-hint" className="text-sm text-graphite">
              The last 3 digits are enough (006, not 6). Full USNs work too. Write NONE if nobody is {mode === 'ABSENT' ? 'absent' : 'present'}.
            </p>
          </div>
        </div>
      ) : !roster ? (
        <p role="status" className="text-graphite">
          Loading roster…
        </p>
      ) : (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">
            Tick the students who are absent. {roster.length} students, {absent.size} absent.
          </legend>
          <ul className="divide-y divide-grey-200 overflow-hidden rounded-card border border-grey-200 bg-white">
            {roster.map((s) => (
              <li key={s.id}>
                <label className={`flex cursor-pointer items-center gap-4 px-4 py-3 ${absent.has(s.id) ? 'bg-orange/10' : ''}`}>
                  <input
                    type="checkbox"
                    checked={absent.has(s.id)}
                    onChange={(e) => {
                      const next = new Set(absent);
                      if (e.target.checked) next.add(s.id);
                      else next.delete(s.id);
                      setAbsent(next);
                    }}
                    aria-label={`Absent: ${s.usn} ${s.name}`}
                    className="size-5 accent-orange"
                  />
                  <span className="tabular w-28 shrink-0 font-medium">{s.usn}</span>
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  <StatusLabel status={absent.has(s.id) ? 'ABSENT' : 'PRESENT'} />
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <Button type="submit" disabled={busy || (method === 'roster' && !roster)} className="justify-self-start">
        {busy ? 'Checking…' : 'Check attendance'}
      </Button>
    </form>
  );
}

function StudentTable({ rows, empty, caption }: { rows: { usn: string; name: string; status: Status }[]; empty: string; caption: string }) {
  if (!rows.length) return <p className="text-graphite">{empty}</p>;
  return (
    <table className="w-full overflow-hidden rounded-card border border-grey-200 bg-white text-left">
      <caption className="sr-only">{caption}</caption>
      <thead className="bg-grey-150 text-sm">
        <tr>
          <th className="px-4 py-2 font-medium">USN</th>
          <th className="px-4 py-2 font-medium">Name</th>
          <th className="px-4 py-2 font-medium">Status</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-grey-200">
        {rows.map((r) => (
          <tr key={r.usn}>
            <td className="tabular px-4 py-3 font-medium">{r.usn}</td>
            <td className="px-4 py-3">{r.name}</td>
            <td className="px-4 py-3">
              <StatusLabel status={r.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Submitted({ attendance, onChange }: { attendance: Attendance; onChange: (a: Attendance) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const tz = useMe().user.institution.timezone;
  const until = attendance.submission?.correctableUntil && dateTimeIn(attendance.submission.correctableUntil, tz);
  const rows = showAll ? attendance.records : attendance.records.filter((r) => r.status === 'ABSENT');

  function applyCorrection(id: string, status: Status, version: number) {
    const records = attendance.records.map((r) => (r.id === id ? { ...r, status, version } : r));
    const absent = records.filter((r) => r.status === 'ABSENT').length;
    onChange({ ...attendance, records, summary: { total: records.length, present: records.length - absent, absent } });
    setEditing(null);
    const r = records.find((x) => x.id === id)!;
    setNotice(`${r.usn} ${r.name} is now marked ${status === 'ABSENT' ? 'absent' : 'present'}.`);
  }

  return (
    <section aria-labelledby="done-heading" className="grid gap-6">
      <div>
        <h2 id="done-heading" className="text-xl font-semibold">
          Attendance submitted
        </h2>
        <p className="mt-1 text-graphite">
          {attendance.submission?.correctable
            ? `You can correct a student until ${until}. Every change needs a reason and is kept in the history.`
            : `The correction window closed${until ? ` on ${until}` : ''}. Ask an operator to reopen it.`}
        </p>
      </div>
      {notice && <Alert tone="info">{notice}</Alert>}
      <SummaryRow summary={attendance.summary} />
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="size-4 accent-orange" />
        Show all students, not only absentees
      </label>
      {rows.length === 0 ? (
        <p className="text-graphite">Everyone was present.</p>
      ) : (
        <ul className="divide-y divide-grey-200 overflow-hidden rounded-card border border-grey-200 bg-white">
          {rows.map((r) => (
            <li key={r.id} className="grid gap-3 px-4 py-3">
              <div className="flex flex-wrap items-center gap-4">
                <span className="tabular w-28 shrink-0 font-medium">{r.usn}</span>
                <span className="min-w-0 flex-1">{r.name}</span>
                <StatusLabel status={r.status} />
                {attendance.submission?.correctable && editing !== r.id && (
                  <button type="button" onClick={() => setEditing(r.id)} className="text-sm font-medium text-steel underline underline-offset-4">
                    Correct<span className="sr-only"> {r.usn}</span>
                  </button>
                )}
              </div>
              {editing === r.id && <Correction record={r} onDone={applyCorrection} onCancel={() => setEditing(null)} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Correction({ record, onDone, onCancel }: { record: AttendanceRecord; onDone: (id: string, s: Status, v: number) => void; onCancel: () => void }) {
  const to: Status = record.status === 'ABSENT' ? 'PRESENT' : 'ABSENT';
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ status: Status; version: number }>(`/attendance/${record.id}`, { method: 'PATCH', body: JSON.stringify({ status: to, reason }) });
      onDone(record.id, r.status, r.version);
    } catch (err) {
      setError(errorText(err, 'Could not save the correction.'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-3 rounded-control bg-grey-100 p-4">
      <p className="font-medium">
        Change {record.usn} to {to === 'ABSENT' ? 'absent' : 'present'}
      </p>
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-1.5">
        <label htmlFor={`reason-${record.id}`} className="text-sm font-medium">
          Reason
        </label>
        <input
          id={`reason-${record.id}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          minLength={5}
          maxLength={500}
          required
          autoFocus
          placeholder="e.g. Arrived late with a medical note"
          className="h-11 rounded-control border border-grey-300 bg-white px-3"
        />
      </div>
      <div className="flex gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save correction'}
        </Button>
        <button type="button" onClick={onCancel} className={secondary}>
          Cancel
        </button>
      </div>
    </form>
  );
}
