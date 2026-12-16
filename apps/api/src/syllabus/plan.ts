/**
 * Teaching plan, derived (nothing stored): topics in syllabus order are laid onto class hours in date order.
 * - planned: where each topic falls on all non-cancelled sessions of the term (moves when sessions are cancelled or added).
 * - forecast: where each not-yet-completed topic falls on the sessions still to come.
 * Weighted by hours, so a 4-hour topic counts four times a 1-hour one.
 */
export interface PlanTopic { id: string; hours: number; coverage: 'COMPLETED' | 'PARTIAL' | null }
export interface PlanSession { date: string; startTime: string; endTime: string }

const EPS = 1e-9;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const sessionHours = (s: PlanSession) => Math.max(0, minutes(s.endTime) - minutes(s.startTime)) / 60;
const round = (n: number) => Math.round(n * 100) / 100;

/** Date on which each topic's cumulative hours are reached, or null if the sessions run out first. */
function lay(topics: PlanTopic[], sessions: PlanSession[]) {
  const out = new Map<string, string | null>();
  let i = 0;
  let capacity = 0;
  let need = 0;
  for (const t of topics) {
    need += t.hours;
    while (capacity + EPS < need && i < sessions.length) capacity += sessionHours(sessions[i++]);
    out.set(t.id, capacity + EPS >= need && i > 0 ? sessions[i - 1].date : null);
  }
  return out;
}

export function buildPlan(topics: PlanTopic[], sessions: PlanSession[], today: string) {
  const ordered = [...sessions].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  const total = topics.reduce((n, t) => n + t.hours, 0);
  const completed = topics.filter((t) => t.coverage === 'COMPLETED').reduce((n, t) => n + t.hours, 0);
  const held = ordered.filter((s) => s.date <= today);
  const upcoming = ordered.filter((s) => s.date > today);
  const plannedToDate = Math.min(total, held.reduce((n, s) => n + sessionHours(s), 0));
  const remainingTopicHours = total - completed;
  const remainingClassHours = upcoming.reduce((n, s) => n + sessionHours(s), 0);

  const planned = lay(topics, ordered);
  const forecast = lay(topics.filter((t) => t.coverage !== 'COMPLETED'), upcoming);
  const pct = (n: number) => (total ? round((n / total) * 100) : 0);

  return {
    topics: topics.map((t) => ({ id: t.id, plannedDate: planned.get(t.id) ?? null, forecastDate: t.coverage === 'COMPLETED' ? null : (forecast.get(t.id) ?? null) })),
    summary: {
      totalHours: round(total),
      completedHours: round(completed),
      completedPercent: pct(completed),
      plannedHoursToDate: round(plannedToDate),
      plannedPercentToDate: pct(plannedToDate),
      hoursBehind: round(Math.max(0, plannedToDate - completed)),
      remainingTopicHours: round(remainingTopicHours),
      remainingClassHours: round(remainingClassHours),
      atRisk: remainingTopicHours > remainingClassHours + EPS,
      sessionsHeld: held.length,
      sessionsRemaining: upcoming.length,
    },
  };
}

/** One plain explanation of the numbers (gate: progress must be explainable). */
export function explain(s: ReturnType<typeof buildPlan>['summary']) {
  if (!s.totalHours) return 'This subject has no syllabus topics yet.';
  const pace = s.hoursBehind > 0 ? `so you are ${s.hoursBehind} hours behind` : 'so you are on track';
  const end = s.atRisk
    ? `Only ${s.remainingClassHours} class hours remain for ${s.remainingTopicHours} hours of topics, so the syllabus will not finish without extra classes.`
    : `${s.remainingClassHours} class hours remain for ${s.remainingTopicHours} hours of topics.`;
  return `${s.completedHours} of ${s.totalHours} syllabus hours completed (${s.completedPercent}%). By today the plan expected ${s.plannedHoursToDate} hours (${s.plannedPercentToDate}%), ${pace}. ${end}`;
}
