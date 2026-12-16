'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ProgressBar, type PlanSummary } from '@/components/syllabus-progress';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { shortDate } from '@/lib/dates';

type Coverage = 'COMPLETED' | 'PARTIAL';
type Plan = {
  allocation: { id: string; subject: { code: string; name: string }; group: string; term: string };
  syllabusId: string | null;
  summary: PlanSummary;
  explanation: string;
  units: {
    id: string;
    number: number;
    title: string;
    topics: { id: string; title: string; hours: number; coverage: Coverage | null; lastTaught: string | null; plannedDate: string | null; forecastDate: string | null }[];
  }[];
};

const STATUS: Record<Coverage, string> = { COMPLETED: 'Completed', PARTIAL: 'Partly done' };

export default function TeachingPlanPage() {
  const { allocationId } = useParams<{ allocationId: string }>();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Plan>(`/teaching-plans/${allocationId}`)
      .then(setPlan)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the teaching plan.'));
  }, [allocationId]);

  return (
    <div className="grid gap-8">
      <Link href="/syllabus" className="text-sm font-medium text-steel underline underline-offset-4">
        ← Syllabus
      </Link>
      {error && <Alert>{error}</Alert>}
      {!plan && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {plan && (
        <>
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-navy sm:text-4xl">{plan.allocation.subject.name}</h1>
              <p className="mt-1 text-graphite">
                {plan.allocation.subject.code} · {plan.allocation.group} · {plan.allocation.term}
              </p>
            </div>
            {plan.syllabusId && (
              // Same-origin link, so the session cookie goes with it and the browser downloads the file.
              <a
                href={`/api/v1/reports/syllabus-progress/export?allocationId=${plan.allocation.id}`}
                className="inline-flex h-11 items-center rounded-control border border-grey-300 bg-white px-4 font-semibold hover:bg-grey-100"
              >
                Download Excel
              </a>
            )}
          </header>

          {!plan.syllabusId ? (
            <EmptyState title="No syllabus yet.">{plan.explanation}</EmptyState>
          ) : (
            <>
              <section aria-label="Progress" className="grid gap-3 rounded-card border border-grey-200 bg-white p-5">
                <ProgressBar summary={plan.summary} />
                <p className="text-graphite">{plan.explanation}</p>
                {plan.summary.atRisk && <Alert tone="info">Topics without an “Expected by” date do not fit in the classes left this term.</Alert>}
              </section>

              {plan.units.map((u) => (
                <section key={u.id} aria-labelledby={`unit-${u.id}`} className="grid gap-2">
                  <h2 id={`unit-${u.id}`} className="text-xl font-semibold text-navy">
                    Unit {u.number}. {u.title}
                  </h2>
                  <div className="overflow-x-auto rounded-card border border-grey-200 bg-white">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-grey-150">
                        <tr>
                          <th scope="col" className="px-3 py-2 font-medium">Topic</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">Hours</th>
                          <th scope="col" className="px-3 py-2 font-medium">Status</th>
                          <th scope="col" className="px-3 py-2 font-medium">Last taught</th>
                          <th scope="col" className="px-3 py-2 font-medium">Planned by</th>
                          <th scope="col" className="px-3 py-2 font-medium">Expected by</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-grey-200">
                        {u.topics.map((t) => (
                          <tr key={t.id}>
                            <th scope="row" className="px-3 py-2 text-left font-normal">
                              {t.title}
                            </th>
                            <td className="tabular px-3 py-2 text-right">{t.hours}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {t.coverage ? <span className={t.coverage === 'COMPLETED' ? 'font-semibold text-navy' : ''}>{STATUS[t.coverage]}</span> : <span className="text-graphite">Not started</span>}
                            </td>
                            <td className="tabular px-3 py-2 whitespace-nowrap">{t.lastTaught ? shortDate(t.lastTaught) : '–'}</td>
                            <td className="tabular px-3 py-2 whitespace-nowrap">{t.plannedDate ? shortDate(t.plannedDate) : 'Beyond term'}</td>
                            <td className="tabular px-3 py-2 whitespace-nowrap">
                              {t.coverage === 'COMPLETED' ? '–' : t.forecastDate ? shortDate(t.forecastDate) : <span className="rounded-control bg-orange px-1.5 py-0.5 text-xs font-semibold text-ink">Needs extra classes</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
