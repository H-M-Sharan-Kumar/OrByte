/** Main navigation. Every section has its own route; unknown ones fall back to the [section] placeholder. */
export const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/timetable', label: 'Timetable' },
  { href: '/attendance', label: 'Attendance' },
  { href: '/students', label: 'Students' },
  { href: '/marks', label: 'Marks' },
  { href: '/syllabus', label: 'Syllabus' },
  { href: '/reports', label: 'Reports' },
  { href: '/studio', label: 'AI Studio' },
] as const;
