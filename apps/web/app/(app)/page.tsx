'use client';

import { useEffect, useState } from 'react';
import { useMe } from '@/components/app-shell';
import { ClassList, type ClassItem } from '@/components/class-list';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { longDate } from '@/lib/dates';

function greeting(timeZone: string) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const me = useMe();
  const [today, setToday] = useState<{ date: string; classes: ClassItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ date: string; classes: ClassItem[] }>('/timetable/today')
      .then(setToday)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load today’s classes.'));
  }, []);

  return (
    <div className="grid gap-10">
      <header>
        <p className="text-graphite">{me.user.institution.name}</p>
        <h1 className="mt-1 text-4xl font-semibold tracking-tight text-navy">
          {greeting(me.user.institution.timezone)}, {me.user.name.split(' ')[0]}
        </h1>
      </header>

      <section aria-labelledby="today-heading" className="grid gap-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="today-heading" className="text-xl font-semibold">
            Today’s classes
          </h2>
          {today && <p className="text-sm text-graphite">{longDate(today.date)}</p>}
        </div>

        {error && <Alert>{error}</Alert>}
        {!today && !error && (
          <p role="status" className="text-graphite">
            Loading…
          </p>
        )}
        {today && today.classes.length === 0 && <EmptyState title="No classes today.">Enjoy the quiet. Your timetable shows the rest of the week.</EmptyState>}
        {today && today.classes.length > 0 && <ClassList classes={today.classes} today={today.date} />}
      </section>
    </div>
  );
}
