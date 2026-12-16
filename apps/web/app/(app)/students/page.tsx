'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type Student = { id: string; usn: string; name: string };

export default function StudentsPage() {
  const [q, setQ] = useState('');
  const [students, setStudents] = useState<Student[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    // Wait for a pause in typing before asking the API.
    const t = setTimeout(() => {
      api<Student[]>(`/students${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
        .then((s) => {
          if (!current) return;
          setStudents(s);
          setError(null);
        })
        .catch((e) => current && setError(e instanceof ApiError ? e.message : 'Could not load students.'));
    }, 250);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <div className="grid gap-8">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight text-navy">Students</h1>
        <p className="mt-1 text-graphite">Everyone in the classes you teach this term.</p>
      </header>

      <div className="grid max-w-md gap-1.5">
        <label htmlFor="search" className="text-sm font-medium">
          Search by USN or name
        </label>
        <input
          id="search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. 021 or Patil"
          className="h-11 rounded-control border border-grey-300 bg-white px-3 placeholder:text-grey-400"
        />
      </div>

      {error && <Alert>{error}</Alert>}
      {!students && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {students && (
        <>
          <p role="status" className="text-sm text-graphite">
            {students.length === 500 ? 'Showing the first 500 students. Search to narrow it down.' : `${students.length} ${students.length === 1 ? 'student' : 'students'}`}
          </p>
          {students.length === 0 ? (
            <EmptyState title="No students found.">{q ? 'Try part of the USN or the name.' : 'No students are in your classes yet.'}</EmptyState>
          ) : (
            <ul className="divide-y divide-grey-200 overflow-hidden rounded-card border border-grey-200 bg-white">
              {students.map((s) => (
                <li key={s.id}>
                  <Link href={`/students/${s.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-grey-100">
                    <span className="tabular w-28 shrink-0 font-medium">{s.usn}</span>
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <span aria-hidden className="text-graphite">
                      →
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
