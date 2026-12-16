import { expectedSessions, localDate } from './schedule.js';

const slots = [
  { allocationId: 'a1', timetableEntryId: 't-mon', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' },
  { allocationId: 'a1', timetableEntryId: 't-wed', dayOfWeek: 3, startTime: '10:00', endTime: '11:00' },
  { allocationId: 'a2', timetableEntryId: 't-mon2', dayOfWeek: 1, startTime: '08:00', endTime: '09:00' },
];
const term = { start: '2026-08-17', end: '2027-01-16' };

describe('expectedSessions', () => {
  it('expands weekly slots over the range, sorted by date then time', () => {
    // 2026-12-14 is a Monday
    const s = expectedSessions(slots, { from: '2026-12-14', to: '2026-12-20' }, term, new Set());
    expect(s.map((x) => `${x.date} ${x.startTime} ${x.timetableEntryId}`)).toEqual([
      '2026-12-14 08:00 t-mon2',
      '2026-12-14 09:00 t-mon',
      '2026-12-16 10:00 t-wed',
    ]);
  });

  it('skips holidays and clips to the term', () => {
    const s = expectedSessions(slots, { from: '2027-01-11', to: '2027-01-31' }, term, new Set(['2027-01-13']));
    // Mon 11 Jan (two slots); Wed 13 Jan is a holiday; the term ends Sat 16 Jan
    expect(s.map((x) => x.date)).toEqual(['2027-01-11', '2027-01-11']);
  });
});

describe('localDate', () => {
  it('uses the institution timezone, not UTC', () => {
    // 20:00 UTC on 16 Dec is already 17 Dec in India
    expect(localDate('Asia/Kolkata', new Date('2026-12-16T20:00:00Z'))).toBe('2026-12-17');
  });
});
