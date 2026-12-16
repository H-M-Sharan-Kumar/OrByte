import type { Metadata } from 'next';

// The marks pages are client components, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'Marks' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
