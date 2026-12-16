'use client';

import { useEffect, useState } from 'react';
import { useMe } from '@/components/app-shell';
import { Alert, EmptyState } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type TodayClass = {
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  subject: { code: string; name: string; kind: 'THEORY' | 'LAB' };
  group: { name: string };
  status: 'SCHEDULED' | 'CANCELLED';
};

function greeting(timeZone: string) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const me = useMe();
  const [today, setToday] = useState<{ date: string; classes: TodayClass[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ date: string; classes: TodayClass[] }>('/timetable/today')
      .then(setToday)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load today’s classes.'));
  }, []);

  const tz = me.user.institution.timezone;
  const dateLabel = today && new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${today.date}T00:00:00Z`));

  return (
    <div className="grid gap-10">
      <header>
        <p className="text-graphite">{me.user.institution.name}</p>
        <h1 className="mt-1 text-4xl font-semibold tracking-tight text-navy">
          {greeting(tz)}, {me.user.name.split(' ')[0]}
        </h1>
      </header>

      <section aria-labelledby="today-heading" className="grid gap-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="today-heading" className="text-xl font-semibold">
            Today’s classes
          </h2>
          {dateLabel && <p className="text-sm text-graphite">{dateLabel}</p>}
        </div>

        {error && <Alert>{error}</Alert>}
        {!today && !error && (
          <p role="status" className="text-graphite">
            Loading…
          </p>
        )}
        {today && today.classes.length === 0 && <EmptyState title="No classes today.">Enjoy the quiet. Your timetable shows the rest of the week.</EmptyState>}
        {today && today.classes.length > 0 && (
          <ul className="grid gap-3">
            {today.classes.map((c) => (
              <li
                key={`${c.subject.code}-${c.group.name}-${c.startTime}`}
                className="grid gap-1 rounded-card border border-grey-200 bg-white p-5 sm:grid-cols-[7rem_1fr_auto] sm:items-center sm:gap-6"
              >
                <p className="tabular font-semibold">
                  {c.startTime}–{c.endTime}
                </p>
                <div className="min-w-0">
                  <p className="font-medium">
                    {c.subject.name} <span className="text-graphite">· {c.subject.code}</span>
                  </p>
                  <p className="text-sm text-graphite">
                    {c.group.name}
                    {c.room && ` · ${c.room}`}
                    {c.subject.kind === 'LAB' && ' · Lab'}
                  </p>
                </div>
                {c.status === 'CANCELLED' && <p className="justify-self-start rounded-control bg-grey-150 px-2 py-1 text-sm font-medium">Cancelled</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
