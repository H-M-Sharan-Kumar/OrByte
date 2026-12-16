import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EmptyState } from '@/components/ui';
import { NAV } from '@/lib/nav';

const find = (section: string) => NAV.find((n) => n.href === `/${section}`);

export async function generateMetadata({ params }: { params: Promise<{ section: string }> }): Promise<Metadata> {
  return { title: find((await params).section)?.label };
}

// shortcut: one placeholder for every section whose screens are not built yet; each gets its own route when built.
export default async function SectionPlaceholder({ params }: { params: Promise<{ section: string }> }) {
  const item = find((await params).section);
  if (!item) notFound();
  return (
    <div className="grid gap-8">
      <h1 className="text-4xl font-semibold tracking-tight text-navy">{item.label}</h1>
      <EmptyState title="Coming soon.">This part of OrByte is being built. The data behind it is already in place.</EmptyState>
    </div>
  );
}
