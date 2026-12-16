/** Main navigation. Sections other than the dashboard show a placeholder until their phase ships. */
export const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/timetable', label: 'Timetable' },
  { href: '/attendance', label: 'Attendance' },
  { href: '/students', label: 'Students' },
  { href: '/marks', label: 'Marks' },
] as const;
