import { Wordmark } from '@/components/ui';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh bg-white lg:grid-cols-[1.1fr_1fr]">
      {/* shortcut: gradient stands in for the owner's licensed photo (FRONTEND_DECISIONS §6.4); swap in next/image when it arrives. */}
      <section aria-hidden className="hidden flex-col justify-between bg-linear-to-br from-orange to-orange-light p-12 lg:flex">
        <Wordmark onOrange />
        <p className="max-w-md font-serif text-5xl leading-[1.1]">Attendance and marks, without the paperwork.</p>
        <p className="text-sm">Precise · Trustworthy · Approachable · Reliable</p>
      </section>
      <section className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <Wordmark className="mb-10 lg:hidden" />
          {children}
        </div>
      </section>
    </main>
  );
}
