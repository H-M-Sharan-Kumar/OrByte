/** Colour language for schedule and class status, shared by the timetable, attendance and dashboard screens. */

export const STATUS: Record<string, { label: string; color: string; bg: string }> = {
  conducted: { label: "Recorded", color: "#15803d", bg: "#ecfdf3" },
  scheduled: { label: "Not recorded", color: "#c2410c", bg: "#fff4ed" },
  cancelled: { label: "Cancelled", color: "#b91c1c", bg: "#fef2f2" },
  rescheduled: { label: "Rescheduled", color: "#6d28d9", bg: "#f5f3ff" },
  holiday: { label: "Holiday", color: "#0369a1", bg: "#f0f9ff" },
  upcoming: { label: "Upcoming", color: "#64748b", bg: "#f8fafc" },
};

export function StatusPill({ state, short }: { state: string; short?: string }) {
  const s = STATUS[state] ?? STATUS.upcoming;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: s.color, background: s.bg }}>
      <span className="size-1.5 rounded-full" style={{ background: s.color }} aria-hidden />{short ?? s.label}
    </span>
  );
}

const SUBJECT = ["#0d9488", "#4f46e5", "#db2777", "#d97706", "#059669", "#0284c7", "#7c3aed", "#ea580c", "#65a30d", "#e11d48"];
/** A stable colour per subject code, so the same subject looks the same on every screen. */
export function subjectColor(code?: string | null) {
  if (!code) return "#94a3b8";
  let h = 0;
  for (const ch of code.replace(/L$/, "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SUBJECT[h % SUBJECT.length];
}

export function Legend({ states }: { states: string[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {states.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: STATUS[k].color }} aria-hidden />{STATUS[k].label}</span>
      ))}
    </div>
  );
}
