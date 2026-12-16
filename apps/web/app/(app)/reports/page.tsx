'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type Report = { id: string; name: string; description: string; parameter: 'allocationId' | 'assessmentId'; path: string };
type Allocation = { id: string; subject: { code: string; name: string }; group: { name: string } };
type Assessment = { id: string; name: string; status: string; allocation: { subject: { code: string }; group: string } };

const link = 'inline-flex h-11 items-center rounded-control border border-grey-300 bg-white px-4 font-semibold hover:bg-grey-100';

export default function ReportsPage() {
  const [catalog, setCatalog] = useState<Report[] | null>(null);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<Report[]>('/reports/catalog'),
      api<{ allocations: Allocation[] }>('/faculty/me/academic-context'),
      api<Assessment[]>('/assessments'),
    ])
      .then(([c, ctx, a]) => {
        setCatalog(c);
        setAllocations(ctx.allocations);
        setAssessments(a);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load reports.'));
  }, []);

  const options = (r: Report) =>
    r.parameter === 'allocationId'
      ? allocations.map((a) => ({ id: a.id, label: `${a.subject.code} ${a.subject.name} · ${a.group.name}` }))
      : assessments.map((a) => ({ id: a.id, label: `${a.allocation.subject.code} · ${a.allocation.group} · ${a.name}${a.status === 'DRAFT' ? ' (draft)' : ''}` }));

  return (
    <div className="grid gap-8">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight text-navy">Reports</h1>
        <p className="mt-1 text-graphite">Excel downloads for your own classes.</p>
      </header>
      {error && <Alert>{error}</Alert>}
      {!catalog && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {catalog && (
        <ul className="grid gap-4">
          {catalog.map((r) => {
            const opts = options(r);
            const value = picked[r.id] ?? opts[0]?.id ?? '';
            return (
              <li key={r.id} className="grid gap-3 rounded-card border border-grey-200 bg-white p-5">
                <div>
                  <h2 className="text-lg font-semibold text-navy">{r.name}</h2>
                  <p className="text-sm text-graphite">{r.description}</p>
                </div>
                {opts.length === 0 ? (
                  <p className="text-sm text-graphite">{r.parameter === 'assessmentId' ? 'Create an assessment in Marks first.' : 'No classes assigned yet.'}</p>
                ) : (
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="grid gap-1.5">
                      <label htmlFor={`pick-${r.id}`} className="text-sm font-medium">
                        {r.parameter === 'assessmentId' ? 'Assessment' : 'Class'}
                      </label>
                      <select id={`pick-${r.id}`} value={value} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.value })} className="h-11 max-w-full rounded-control border border-grey-300 bg-white px-3">
                        {opts.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {/* Same-origin link, so the session cookie goes with it and the browser downloads the file. */}
                    <a href={`${r.path}?${r.parameter}=${value}`} className={link}>
                      Download Excel<span className="sr-only">: {r.name}</span>
                    </a>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
