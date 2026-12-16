'use client';

import { useEffect, useState } from 'react';
import { useMe } from '@/components/app-shell';
import { ClassList, type ClassItem } from '@/components/class-list';
import { Alert } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { addDays, longDate, mondayOf, shortDate, todayIn } from '@/lib/dates';

type Calendar = { term: { name: string; startDate: string; endDate: string }; holidays: { date: string; name: string }[] };

const secondary = 'inline-flex h-10 items-center rounded-control border border-grey-300 bg-white px-4 text-sm font-semibold hover:bg-grey-100 disabled:opacity-50';

export default function TimetablePage() {
  const me = useMe();
  const today = todayIn(me.user.institution.timezone);
  const [week, setWeek] = useState(mondayOf(today));
  const [classes, setClasses] = useState<ClassItem[] | null>(null);
  const [calendar, setCalendar] = useState<Calendar | null>(null);
  const [error, setError] = useState<string | null>(null);
  const end = addDays(week, 6);

  useEffect(() => {
    api<Calendar>('/academic-calendar').then(setCalendar, () => undefined); // holidays are a nicety; the week still works without them
  }, []);

  useEffect(() => {
    let current = true;
    setClasses(null);
    setError(null);
    api<ClassItem[]>(`/timetable?from=${week}&to=${end}`)
      .then((c) => current && setClasses(c))
      .catch((e) => current && setError(e instanceof ApiError ? e.message : 'Could not load the timetable.'));
    return () => {
      current = false;
    };
  }, [week, end]);

  const holidays = new Map(calendar?.holidays.map((h) => [h.date, h.name]));
  // Monday to Saturday always; Sunday only when something is scheduled on it.
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d, i) => i < 6 || classes?.some((c) => c.date === d));

  return (
    <div className="grid gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-navy">Timetable</h1>
          <p className="mt-1 text-graphite">
            {calendar ? `${calendar.term.name} · ` : ''}
            {shortDate(week)} – {shortDate(end)}
          </p>
        </div>
        <nav aria-label="Week" className="flex flex-wrap gap-2">
          <button type="button" className={secondary} onClick={() => setWeek(addDays(week, -7))}>
            ← Previous week
          </button>
          <button type="button" className={secondary} onClick={() => setWeek(mondayOf(today))} disabled={week === mondayOf(today)}>
            This week
          </button>
          <button type="button" className={secondary} onClick={() => setWeek(addDays(week, 7))}>
            Next week →
          </button>
        </nav>
      </header>

      {error && <Alert>{error}</Alert>}
      {!classes && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {classes &&
        days.map((d) => {
          const dayClasses = classes.filter((c) => c.date === d);
          return (
            <section key={d} aria-labelledby={`day-${d}`} className="grid gap-3">
              <h2 id={`day-${d}`} className="flex items-center gap-3 text-lg font-semibold">
                {longDate(d)}
                {d === today && <span className="rounded-control bg-orange px-2 py-0.5 text-xs font-semibold text-ink">Today</span>}
              </h2>
              {holidays.has(d) ? (
                <p className="rounded-card border border-grey-200 bg-ice px-5 py-4">Holiday: {holidays.get(d)}</p>
              ) : dayClasses.length === 0 ? (
                <p className="text-graphite">No classes.</p>
              ) : (
                <ClassList classes={dayClasses} today={today} />
              )}
            </section>
          );
        })}
    </div>
  );
}
