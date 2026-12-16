/** Dates are "YYYY-MM-DD" strings in the institution's local calendar; times are "HH:MM". */
export interface Slot {
  allocationId: string;
  timetableEntryId: string;
  dayOfWeek: number; // ISO 1 = Monday
  startTime: string;
  endTime: string;
}

export interface ExpectedSession extends Slot {
  date: string;
}

/**
 * Expected sessions = weekly timetable slots on every date in [from, to] that falls inside the term and is not a holiday.
 * Nothing is stored: class_sessions rows are created lazily when the faculty acts on one.
 */
export function expectedSessions(slots: Slot[], range: { from: string; to: string }, term: { start: string; end: string }, holidays: Set<string>): ExpectedSession[] {
  const from = range.from > term.start ? range.from : term.start;
  const to = range.to < term.end ? range.to : term.end;
  const out: ExpectedSession[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (holidays.has(date)) continue;
    const dow = d.getUTCDay() || 7;
    for (const s of slots) if (s.dayOfWeek === dow) out.push({ ...s, date });
  }
  return out.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
}

/** Today's date in the institution's timezone as YYYY-MM-DD. */
export const localDate = (timeZone: string, at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
