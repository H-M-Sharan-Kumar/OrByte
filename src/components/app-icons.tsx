import { Activity, BookOpen, BookOpenCheck, CalendarCheck, CalendarDays, CalendarRange, CalendarX2, Camera, ChartColumn, ClipboardCheck, Clock, Eye, FilePlus2, FileUp, GraduationCap, History, Inbox, KeyRound, Layers, LayoutGrid, LayoutList, Link2, ListChecks, LogOut, PencilLine, Plug, Settings, ShieldAlert, SlidersHorizontal, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import { ExcelIcon } from "./brand";

/** One colour per section, shared by the sidebar and the page headings. */
const ICONS = {
  dashboard: { glyph: LayoutGrid, bg: "from-[#6d7dff] to-[#3b5bfd]" },
  timetable: { glyph: CalendarDays, bg: "from-[#ffae4a] to-[#f97316]" },
  attendance: { glyph: ClipboardCheck, bg: "from-[#34d399] to-[#059669]" },
  marks: { glyph: BookOpenCheck, bg: "from-[#c084fc] to-[#7c3aed]" },
  students: { glyph: GraduationCap, bg: "from-[#f472b6] to-[#e11d48]" },
  reports: { glyph: null, bg: "from-[#f0fbf3] to-[#d6f2df]" }, // the Excel logo itself
  setup: { glyph: SlidersHorizontal, bg: "from-[#2dd4bf] to-[#0e7490]" },
  settings: { glyph: Settings, bg: "from-[#94a3b8] to-[#475569]" },
  signout: { glyph: LogOut, bg: "from-[#fb7185] to-[#dc2626]" },
  // cards and empty states
  classes: { glyph: CalendarCheck, bg: "from-[#38bdf8] to-[#2563eb]" },
  today: { glyph: Sparkles, bg: "from-[#a78bfa] to-[#db2777]" },
  clock: { glyph: Clock, bg: "from-[#38bdf8] to-[#0284c7]" },
  activity: { glyph: Activity, bg: "from-[#fbbf24] to-[#ea580c]" },
  chart: { glyph: ChartColumn, bg: "from-[#34d399] to-[#0d9488]" },
  record: { glyph: ListChecks, bg: "from-[#34d399] to-[#059669]" },
  photo: { glyph: Camera, bg: "from-[#38bdf8] to-[#4f46e5]" },
  preview: { glyph: Eye, bg: "from-[#fbbf24] to-[#d97706]" },
  history: { glyph: History, bg: "from-[#818cf8] to-[#4338ca]" },
  account: { glyph: UserRound, bg: "from-[#818cf8] to-[#4f46e5]" },
  password: { glyph: KeyRound, bg: "from-[#fbbf24] to-[#d97706]" },
  plug: { glyph: Plug, bg: "from-[#2dd4bf] to-[#0f766e]" },
  alert: { glyph: TriangleAlert, bg: "from-[#fb923c] to-[#dc2626]" },
  verify: { glyph: ShieldAlert, bg: "from-[#fbbf24] to-[#dc2626]" },
  year: { glyph: CalendarRange, bg: "from-[#ffae4a] to-[#f97316]" },
  sections: { glyph: LayoutList, bg: "from-[#60a5fa] to-[#4f46e5]" },
  subjects: { glyph: BookOpen, bg: "from-[#c084fc] to-[#9333ea]" },
  link: { glyph: Link2, bg: "from-[#2dd4bf] to-[#0891b2]" },
  versions: { glyph: Layers, bg: "from-[#818cf8] to-[#6d28d9]" },
  draft: { glyph: FilePlus2, bg: "from-[#4ade80] to-[#16a34a]" },
  import: { glyph: FileUp, bg: "from-[#38bdf8] to-[#0369a1]" },
  edit: { glyph: PencilLine, bg: "from-[#c084fc] to-[#7c3aed]" },
  holiday: { glyph: CalendarX2, bg: "from-[#fb7185] to-[#e11d48]" },
  empty: { glyph: Inbox, bg: "from-[#cbd5e1] to-[#94a3b8]" },
} as const;
export type AppIconName = keyof typeof ICONS;

const SIZE = { xs: "size-5 rounded-md [&>svg]:size-3", sm: "size-7 rounded-lg [&>svg]:size-4", md: "size-10 rounded-xl [&>svg]:size-[18px]", lg: "size-12 rounded-2xl [&>svg]:size-6" };

export function AppIcon({ name, size = "sm", className }: { name: AppIconName; size?: keyof typeof SIZE; className?: string }) {
  const { glyph: Glyph, bg } = ICONS[name];
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center bg-gradient-to-br text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_2px_6px_-2px_rgb(22_24_29/0.35)] [&>svg]:stroke-[2] ${bg} ${SIZE[size]} ${className ?? ""}`}>
      {Glyph ? <Glyph /> : <ExcelIcon className={size === "lg" ? "size-7" : size === "md" ? "size-6" : size === "xs" ? "size-3.5" : "size-[18px]"} />}
    </span>
  );
}
