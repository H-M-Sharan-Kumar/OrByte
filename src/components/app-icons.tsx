import { BookOpenCheck, CalendarDays, ClipboardCheck, GraduationCap, LayoutGrid, LogOut, Settings, SlidersHorizontal } from "lucide-react";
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
} as const;
export type AppIconName = keyof typeof ICONS;

const SIZE = { sm: "size-7 rounded-lg [&>svg]:size-4", md: "size-10 rounded-xl [&>svg]:size-[18px]", lg: "size-12 rounded-2xl [&>svg]:size-6" };

export function AppIcon({ name, size = "sm", className }: { name: AppIconName; size?: keyof typeof SIZE; className?: string }) {
  const { glyph: Glyph, bg } = ICONS[name];
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center bg-gradient-to-br text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_2px_6px_-2px_rgb(22_24_29/0.35)] [&>svg]:stroke-[2] ${bg} ${SIZE[size]} ${className ?? ""}`}>
      {Glyph ? <Glyph /> : <ExcelIcon className={size === "lg" ? "size-7" : size === "md" ? "size-6" : "size-[18px]"} />}
    </span>
  );
}
