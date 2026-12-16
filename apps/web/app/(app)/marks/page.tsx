'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, EmptyState, Field } from '@/components/ui';
import { ApiError, api, post } from '@/lib/api';

type Allocation = { id: string; subject: { code: string; name: string }; group: { name: string } };
type Assessment = {
  id: string;
  name: string;
  type: string;
  maxMarks: number;
  status: 'DRAFT' | 'SUBMITTED';
  entered: number;
  allocation: { id: string; subject: { code: string; name: string }; group: string };
};

const TYPES = [
  ['INTERNAL', 'Internal assessment'],
  ['ASSIGNMENT', 'Assignment'],
  ['QUIZ', 'Quiz'],
  ['LAB', 'Lab'],
  ['OTHER', 'Other'],
] as const;
const typeLabel = Object.fromEntries(TYPES) as Record<string, string>;
const select = 'h-11 rounded-control border border-grey-300 bg-white px-3';

function NewAssessment({ allocations }: { allocations: Allocation[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pass = String(f.get('passMarks') ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      const a = await post<{ id: string }>('/assessments', {
        allocationId: f.get('allocationId'),
        name: f.get('name'),
        type: f.get('type'),
        maxMarks: Number(f.get('maxMarks')),
        passMarks: pass ? Number(pass) : null,
        decimalPlaces: Number(f.get('decimalPlaces')),
      });
      router.push(`/marks/${a.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the assessment.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-5 rounded-card border border-grey-200 bg-white p-5" aria-labelledby="new-heading">
      <h2 id="new-heading" className="text-xl font-semibold">
        New assessment
      </h2>
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <label htmlFor="allocationId" className="text-sm font-medium">
            Class
          </label>
          <select id="allocationId" name="allocationId" required className={select}>
            {allocations.map((a) => (
              <option key={a.id} value={a.id}>
                {a.subject.code} · {a.subject.name} · {a.group.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="type" className="text-sm font-medium">
            Type
          </label>
          <select id="type" name="type" className={select}>
            {TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <Field label="Name" id="name" name="name" required maxLength={100} placeholder="e.g. IA 1" />
        <Field label="Maximum marks" id="maxMarks" name="maxMarks" type="number" required min={1} max={1000} step="any" defaultValue={20} inputMode="decimal" />
        <Field label="Pass mark (optional)" id="passMarks" name="passMarks" type="number" min={0} max={1000} step="any" inputMode="decimal" hint="Leave empty if this assessment has no pass mark." />
        <div className="grid gap-1.5">
          <label htmlFor="decimalPlaces" className="text-sm font-medium">
            Decimal places allowed
          </label>
          <select id="decimalPlaces" name="decimalPlaces" className={select} defaultValue="0">
            <option value="0">Whole marks only</option>
            <option value="1">1 (e.g. 7.5)</option>
            <option value="2">2 (e.g. 7.25)</option>
          </select>
        </div>
      </div>
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create and enter marks'}
        </Button>
      </div>
    </form>
  );
}

export default function MarksPage() {
  const [allocations, setAllocations] = useState<Allocation[] | null>(null);
  const [assessments, setAssessments] = useState<Assessment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    Promise.all([api<{ allocations: Allocation[] }>('/faculty/me/academic-context'), api<Assessment[]>('/assessments')])
      .then(([ctx, list]) => {
        setAllocations(ctx.allocations);
        setAssessments(list);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load assessments.'));
  }, []);

  return (
    <div className="grid gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-navy">Marks</h1>
          <p className="mt-1 text-graphite">Internal assessments, assignments, quizzes and lab marks for your classes.</p>
        </div>
        {allocations && allocations.length > 0 && !creating && <Button onClick={() => setCreating(true)}>New assessment</Button>}
      </header>

      {error && <Alert>{error}</Alert>}
      {!assessments && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {creating && allocations && <NewAssessment allocations={allocations} />}

      {assessments &&
        (assessments.length === 0 ? (
          !creating && <EmptyState title="No assessments yet.">Create one to start entering marks.</EmptyState>
        ) : (
          <ul className="divide-y divide-grey-200 overflow-hidden rounded-card border border-grey-200 bg-white">
            {assessments.map((a) => (
              <li key={a.id}>
                <Link href={`/marks/${a.id}`} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-5 py-4 hover:bg-grey-100">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{a.name}</span>
                    <span className="block text-sm text-graphite">
                      {a.allocation.subject.code} · {a.allocation.subject.name} · {a.allocation.group} · {typeLabel[a.type]} · out of {a.maxMarks}
                    </span>
                  </span>
                  <span className="tabular text-sm text-graphite">{a.entered} entered</span>
                  {a.status === 'SUBMITTED' ? (
                    <span className="rounded-control bg-sky px-2 py-0.5 text-sm font-semibold text-navy">Submitted</span>
                  ) : (
                    <span className="rounded-control bg-grey-150 px-2 py-0.5 text-sm font-semibold">Draft</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
