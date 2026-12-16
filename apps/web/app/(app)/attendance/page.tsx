'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useMe } from '@/components/app-shell';
import { ClassList, type ClassItem } from '@/components/class-list';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { longDate, todayIn } from '@/lib/dates';

export default function AttendancePage() {
  const me = useMe();
  const today = todayIn(me.user.institution.timezone);
  const [date, setDate] = useState(today);
  const [classes, setClasses] = useState<ClassItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!date) return;
    let current = true;
    setClasses(null);
    setError(null);
    api<ClassItem[]>(`/timetable?from=${date}&to=${date}`)
      .then((c) => current && setClasses(c))
      .catch((e) => current && setError(e instanceof ApiError ? e.message : 'Could not load classes for this day.'));
    return () => {
      current = false; // ignore a slow response for a date the user already changed
    };
  }, [date]);

  return (
    <div className="grid gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-navy">Attendance</h1>
          <p className="mt-1 text-graphite">Pick a class to take or review its attendance.</p>
        </div>
        <Link href="/attendance/register" className="text-sm font-medium text-steel underline underline-offset-4">
          Attendance register
        </Link>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <label htmlFor="date" className="text-sm font-medium">
            Date
          </label>
          <input
            id="date"
            type="date"
            value={date}
            max={today}
            onChange={(e) => setDate(e.target.value)}
            className="h-11 rounded-control border border-grey-300 bg-white px-3 tabular"
          />
        </div>
        {date !== today && (
          <button type="button" onClick={() => setDate(today)} className="h-11 rounded-control px-3 text-sm font-medium text-steel underline underline-offset-4">
            Back to today
          </button>
        )}
      </div>

      <section aria-labelledby="day-heading" className="grid gap-4">
        <h2 id="day-heading" className="text-xl font-semibold">
          {date ? longDate(date) : 'Choose a date'}
        </h2>
        {error && <Alert>{error}</Alert>}
        {!classes && !error && date && (
          <p role="status" className="text-graphite">
            Loading…
          </p>
        )}
        {classes?.length === 0 && <EmptyState title="No classes on this day.">It may be a holiday, a weekend, or outside the term.</EmptyState>}
        {classes && classes.length > 0 && <ClassList classes={classes} today={today} />}
      </section>
    </div>
  );
}
