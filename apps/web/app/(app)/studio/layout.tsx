import type { Metadata } from 'next';

// The AI Studio page is a client component, which cannot export metadata themselves.
export const metadata: Metadata = { title: 'AI Studio' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
