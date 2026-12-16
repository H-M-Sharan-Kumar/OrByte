import type { Metadata } from 'next';

// The reports pages are client components, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'Reports' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
