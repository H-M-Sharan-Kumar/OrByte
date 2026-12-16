import type { Metadata } from 'next';

// The timetable pages are client components, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'Timetable' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
