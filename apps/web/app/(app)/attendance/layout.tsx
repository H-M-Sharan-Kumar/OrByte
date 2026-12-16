import type { Metadata } from 'next';

// The attendance pages are client components, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'Attendance' };

export default function AttendanceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
