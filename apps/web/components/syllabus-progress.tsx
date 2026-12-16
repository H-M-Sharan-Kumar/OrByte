export type PlanSummary = {
  totalHours: number;
  completedHours: number;
  completedPercent: number;
  plannedHoursToDate: number;
  plannedPercentToDate: number;
  hoursBehind: number;
  remainingTopicHours: number;
  remainingClassHours: number;
  atRisk: boolean;
};

/** Completed hours as a filled bar, with a marker where the plan expects you to be today. The numbers are always in text too. */
export function ProgressBar({ summary }: { summary: PlanSummary }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex justify-between text-sm">
        <span>
          <span className="tabular font-semibold">{summary.completedPercent}%</span> completed
        </span>
        <span className="text-graphite">
          Plan by today: <span className="tabular">{summary.plannedPercentToDate}%</span>
        </span>
      </div>
      <div aria-hidden className="relative h-3 rounded-full bg-grey-200">
        <div className="h-3 rounded-full bg-navy" style={{ width: `${Math.min(100, summary.completedPercent)}%` }} />
        <div className="absolute -top-1 h-5 w-1 rounded-full bg-orange" style={{ left: `calc(${Math.min(100, summary.plannedPercentToDate)}% - 2px)` }} />
      </div>
    </div>
  );
}
