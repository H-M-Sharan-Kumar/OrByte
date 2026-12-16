import { buildPlan, explain } from './plan.js';

const s = (date: string, startTime = '09:00', endTime = '10:00') => ({ date, startTime, endTime });

describe('buildPlan', () => {
  const topics = [
    { id: 'a', hours: 1, coverage: 'COMPLETED' as const },
    { id: 'b', hours: 2, coverage: 'PARTIAL' as const },
    { id: 'c', hours: 1, coverage: null },
  ];
  const sessions = [s('2026-09-07'), s('2026-09-09'), s('2026-09-14'), s('2026-09-16')];

  it('weights progress by hours, not topic count', () => {
    const p = buildPlan(topics, sessions, '2026-09-10');
    expect(p.summary.totalHours).toBe(4);
    expect(p.summary.completedHours).toBe(1);
    expect(p.summary.completedPercent).toBe(25);
    // Two 1-hour classes held by 10 Sep: the plan expected 2 hours.
    expect(p.summary.plannedHoursToDate).toBe(2);
    expect(p.summary.hoursBehind).toBe(1);
  });

  it('plans each topic on the session where its hours run out', () => {
    const p = buildPlan(topics, sessions, '2026-09-10');
    expect(p.topics.map((t) => t.plannedDate)).toEqual(['2026-09-07', '2026-09-14', '2026-09-16']);
    // Forecast lays the unfinished b (2h) and c (1h) onto the two remaining classes: c does not fit.
    expect(p.topics.map((t) => t.forecastDate)).toEqual([null, '2026-09-16', null]);
    expect(p.summary.atRisk).toBe(true);
    expect(explain(p.summary)).toContain('will not finish without extra classes');
  });

  it('counts a two-hour lab as two hours and handles an empty syllabus', () => {
    const p = buildPlan([{ id: 'x', hours: 2, coverage: null }], [s('2026-09-07', '14:00', '16:00')], '2026-09-01');
    expect(p.topics[0].plannedDate).toBe('2026-09-07');
    expect(p.summary.atRisk).toBe(false);
    expect(explain(buildPlan([], sessions, '2026-09-10').summary)).toBe('This subject has no syllabus topics yet.');
  });
});
