'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, post } from '@/lib/api';
import { Alert } from './ui';

export type ClassItem = {
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  allocationId: string;
  subject: { code: string; name: string; kind: 'THEORY' | 'LAB' };
  group: { name: string };
  sessionId: string | null;
  status: 'SCHEDULED' | 'CANCELLED';
  attendanceTaken: boolean;
};

const secondaryButton = 'inline-flex h-10 items-center rounded-control border border-grey-300 bg-white px-4 text-sm font-semibold hover:bg-grey-100';
const primaryButton = 'inline-flex h-10 items-center rounded-control bg-orange px-4 text-sm font-semibold text-ink hover:bg-orange-light disabled:opacity-60';

/** Timetabled classes for a day, each with a button that opens (or creates) its class session. */
export function ClassList({ classes, today }: { classes: ClassItem[]; today: string }) {
  const router = useRouter();
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function open(c: ClassItem, key: string) {
    setError(null);
    if (c.sessionId) return router.push(`/attendance/${c.sessionId}`);
    setOpening(key);
    try {
      const s = await post<{ id: string }>('/class-sessions', { allocationId: c.allocationId, date: c.date, startTime: c.startTime });
      router.push(`/attendance/${s.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not open this class. Try again.');
      setOpening(null);
    }
  }

  return (
    <div className="grid gap-3">
      {error && <Alert>{error}</Alert>}
      <ul className="grid gap-3">
        {classes.map((c) => {
          const key = `${c.allocationId}-${c.date}-${c.startTime}`;
          return (
            <li key={key} className="grid gap-3 rounded-card border border-grey-200 bg-white p-5 sm:grid-cols-[7rem_1fr_auto] sm:items-center sm:gap-6">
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
              <div className="justify-self-start sm:justify-self-end">
                {c.status === 'CANCELLED' ? (
                  <span className="rounded-control bg-grey-150 px-2 py-1 text-sm font-medium">Cancelled</span>
                ) : c.attendanceTaken ? (
                  <button type="button" className={secondaryButton} onClick={() => open(c, key)}>
                    <span aria-hidden className="mr-2 size-2 rounded-full bg-steel" />
                    Attendance taken
                  </button>
                ) : c.date > today ? (
                  <span className="text-sm text-graphite">Upcoming</span>
                ) : (
                  <button type="button" className={primaryButton} disabled={opening === key} onClick={() => open(c, key)}>
                    {opening === key ? 'Opening…' : 'Take attendance'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
