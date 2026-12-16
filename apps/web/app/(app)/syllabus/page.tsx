'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ProgressBar, type PlanSummary } from '@/components/syllabus-progress';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type Row = {
  allocation: { id: string; subject: { code: string; name: string }; group: string };
  hasSyllabus: boolean;
  summary: PlanSummary;
  explanation: string;
};

export default function SyllabusPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Row[]>('/syllabus/progress')
      .then(setRows)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load syllabus progress.'));
  }, []);

  return (
    <div className="grid gap-8">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight text-navy">Syllabus</h1>
        <p className="mt-1 text-graphite">How far each class has come, against the plan built from your timetable. Record topics on each class’s attendance page.</p>
      </header>
      {error && <Alert>{error}</Alert>}
      {!rows && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {rows?.length === 0 && <EmptyState title="No classes assigned yet.">Your institution has not allocated any subjects to you this term.</EmptyState>}
      {rows && rows.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2">
          {rows.map((r) => (
            <li key={r.allocation.id} className="grid gap-3 rounded-card border border-grey-200 bg-white p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-navy">
                    <Link href={`/syllabus/${r.allocation.id}`} className="hover:underline">
                      {r.allocation.subject.name}
                    </Link>
                  </h2>
                  <p className="text-sm text-graphite">
                    {r.allocation.subject.code} · {r.allocation.group}
                  </p>
                </div>
                {r.summary.atRisk && <span className="shrink-0 rounded-control bg-orange px-2 py-0.5 text-xs font-semibold text-ink">Needs extra classes</span>}
              </div>
              {r.hasSyllabus && <ProgressBar summary={r.summary} />}
              <p className="text-sm text-graphite">{r.explanation}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
