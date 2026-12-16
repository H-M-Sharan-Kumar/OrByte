'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { shortDate } from '@/lib/dates';

type Allocation = { id: string; subject: { code: string; name: string }; group: { name: string } };
type Register = {
  sessions: { id: string; date: string; startTime: string }[];
  students: { id: string; usn: string; name: string; statuses: ('PRESENT' | 'ABSENT' | null)[]; present: number; held: number; percentage: number | null }[];
};
type Analytics = { threshold: number; averagePercentage: number | null; belowThreshold: { id: string }[] };

export default function RegisterPage() {
  const [allocations, setAllocations] = useState<Allocation[] | null>(null);
  const [allocationId, setAllocationId] = useState('');
  const [data, setData] = useState<{ register: Register; analytics: Analytics } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ allocations: Allocation[] }>('/faculty/me/academic-context')
      .then((c) => {
        setAllocations(c.allocations);
        setAllocationId(c.allocations[0]?.id ?? '');
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your classes.'));
  }, []);

  useEffect(() => {
    if (!allocationId) return;
    let current = true;
    setData(null);
    setError(null);
    const q = `allocationId=${allocationId}`;
    // The low-attendance rule lives on the server; analytics returns its threshold and who is below it.
    Promise.all([api<Register>(`/attendance/register?${q}`), api<Analytics>(`/attendance/analytics?${q}`)])
      .then(([register, analytics]) => current && setData({ register, analytics }))
      .catch((e) => current && setError(e instanceof ApiError ? e.message : 'Could not load the register.'));
    return () => {
      current = false;
    };
  }, [allocationId]);

  const below = new Set(data?.analytics.belowThreshold.map((s) => s.id));

  return (
    <div className="grid gap-8">
      <Link href="/attendance" className="text-sm font-medium text-steel underline underline-offset-4">
        ← Attendance
      </Link>
      <header>
        <h1 className="text-4xl font-semibold tracking-tight text-navy">Attendance register</h1>
        <p className="mt-1 text-graphite">Every submitted class for one subject and group, with each student’s percentage.</p>
      </header>

      {allocations && allocations.length > 0 && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="grid gap-1.5">
            <label htmlFor="allocation" className="text-sm font-medium">
              Class
            </label>
            <select id="allocation" value={allocationId} onChange={(e) => setAllocationId(e.target.value)} className="h-11 rounded-control border border-grey-300 bg-white px-3">
              {allocations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.subject.code} {a.subject.name} · {a.group.name}
                </option>
              ))}
            </select>
          </div>
          {data && data.register.sessions.length > 0 && (
            // Same-origin link, so the session cookie goes with it and the browser downloads the file.
            <a
              href={`/api/v1/attendance/register/export?allocationId=${allocationId}`}
              className="inline-flex h-11 items-center rounded-control border border-grey-300 bg-white px-4 font-semibold hover:bg-grey-100"
            >
              Download Excel
            </a>
          )}
        </div>
      )}

      {error && <Alert>{error}</Alert>}
      {allocations?.length === 0 && <EmptyState title="No classes assigned yet.">Your institution has not allocated any subjects to you this term.</EmptyState>}
      {allocationId && !data && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {data && data.register.sessions.length === 0 && <EmptyState title="No attendance yet.">Submitted classes will appear here.</EmptyState>}
      {data && data.register.sessions.length > 0 && (
        <>
          <p className="text-graphite">
            {data.register.sessions.length} {data.register.sessions.length === 1 ? 'class' : 'classes'} held · average {data.analytics.averagePercentage ?? '–'}% · {below.size} below {data.analytics.threshold}%
          </p>
          <div className="overflow-x-auto rounded-card border border-grey-200 bg-white">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Attendance register. P is present, A is absent.</caption>
              <thead className="bg-grey-150">
                <tr>
                  <th scope="col" className="sticky left-0 bg-grey-150 px-3 py-2 font-medium">
                    Student
                  </th>
                  {data.register.sessions.map((s) => (
                    <th key={s.id} scope="col" className="tabular whitespace-nowrap px-2 py-2 text-center font-medium">
                      <Link href={`/attendance/${s.id}`} className="hover:underline">
                        {shortDate(s.date)}
                        <span className="block text-xs font-normal text-graphite">{s.startTime}</span>
                      </Link>
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Attended
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    %
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-grey-200">
                {data.register.students.map((st) => (
                  <tr key={st.id}>
                    <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left font-normal whitespace-nowrap">
                      <span className="tabular font-medium">{st.usn}</span> <span className="text-graphite">{st.name}</span>
                    </th>
                    {st.statuses.map((x, i) => (
                      <td key={data.register.sessions[i].id} className={`tabular px-2 py-2 text-center ${x === 'ABSENT' ? 'bg-orange/15 font-semibold' : 'text-graphite'}`}>
                        {x === 'PRESENT' ? 'P' : x === 'ABSENT' ? 'A' : '–'}
                      </td>
                    ))}
                    <td className="tabular px-3 py-2 text-right">
                      {st.present}/{st.held}
                    </td>
                    <td className="tabular px-3 py-2 text-right whitespace-nowrap">
                      {below.has(st.id) && (
                        <span className="mr-1 rounded-control bg-orange px-1.5 py-0.5 text-xs font-semibold text-ink">Below {data.analytics.threshold}%</span>
                      )}
                      <span className={below.has(st.id) ? 'font-semibold' : ''}>{st.percentage ?? '–'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
