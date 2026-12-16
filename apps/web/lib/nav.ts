/** Main navigation. Sections without their own route yet (Marks) show the [section] placeholder. */
export const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/timetable', label: 'Timetable' },
  { href: '/attendance', label: 'Attendance' },
  { href: '/students', label: 'Students' },
  { href: '/marks', label: 'Marks' },
] as const;
