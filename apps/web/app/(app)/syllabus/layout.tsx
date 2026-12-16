import type { Metadata } from 'next';

// The syllabus pages are client components, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'Syllabus' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
