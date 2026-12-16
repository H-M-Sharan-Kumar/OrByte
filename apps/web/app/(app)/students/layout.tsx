import type { Metadata } from 'next';

// The students pages are client components, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'Students' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
