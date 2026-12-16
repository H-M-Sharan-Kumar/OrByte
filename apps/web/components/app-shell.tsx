'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState } from 'react';
import { ApiError, api, post } from '@/lib/api';
import { NAV } from '@/lib/nav';
import { Alert, Button, Wordmark } from './ui';

export type Me = {
  id: string;
  designation: string | null;
  department: { name: string; code: string };
  user: { name: string; email: string; institution: { name: string; timezone: string } };
};

const MeContext = createContext<Me | null>(null);
/** The signed-in faculty profile; only available inside the app shell. */
export const useMe = () => useContext(MeContext)!;

async function signOut() {
  await post('/auth/sign-out', {}).catch(() => undefined);
  window.location.assign('/login');
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      <ul className="grid gap-1">
        {NAV.map((item, i) => {
          const active = item.href === '/' ? path === '/' : path.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={`flex items-baseline gap-1 rounded-control border-l-4 px-3 py-2 font-medium ${
                  active ? 'border-orange bg-orange/10 text-ink' : 'border-transparent text-graphite hover:bg-grey-100 hover:text-ink'
                }`}
              >
                {item.label}
                {/* Numbered superscripts, as in the brand guide's section nav. */}
                <sup aria-hidden className="text-[0.65rem] text-grey-400">
                  {String(i + 1).padStart(2, '0')}
                </sup>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Account({ me }: { me: Me }) {
  return (
    <div className="grid gap-3 border-t border-grey-200 pt-4">
      <div className="min-w-0">
        <p className="truncate font-medium">{me.user.name}</p>
        <p className="truncate text-sm text-graphite">{me.user.email}</p>
      </div>
      <button type="button" onClick={signOut} className="justify-self-start text-sm text-steel underline underline-offset-4">
        Sign out
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    api<Me>('/faculty/me')
      .then(setMe)
      .catch((e) => {
        // Stale or missing session: the proxy only checks that a cookie exists, the API is the real check.
        if (e instanceof ApiError && e.status === 401) window.location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
        else setError(e instanceof ApiError ? e.message : 'Could not reach OrByte. Check your connection and reload.');
      });
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  if (error)
    return (
      <main className="mx-auto grid max-w-md gap-4 px-6 py-24">
        <Wordmark />
        <Alert>{error}</Alert>
        <Button type="button" onClick={signOut} className="justify-self-start">
          Sign out
        </Button>
      </main>
    );
  if (!me)
    return (
      <p role="status" className="p-12 text-graphite">
        Loading…
      </p>
    );

  return (
    <MeContext.Provider value={me}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-white focus:px-4 focus:py-2">
        Skip to content
      </a>
      <div className="min-h-dvh lg:grid lg:grid-cols-[260px_1fr]">
        <aside className="hidden border-r border-grey-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:gap-8 lg:p-6">
          <Link href="/" aria-label="OrByte home">
            <Wordmark />
          </Link>
          <div className="flex-1">
            <Nav />
          </div>
          <Account me={me} />
        </aside>

        {/* Small screens: top bar with a Menu button, as in the brand guide's mobile nav. */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-grey-200 bg-white px-4 py-3 lg:hidden">
          <Link href="/" aria-label="OrByte home">
            <Wordmark />
          </Link>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen((o) => !o)}
            className="rounded-control px-3 py-2 font-medium hover:bg-grey-100"
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </header>
        {menuOpen && (
          <div id="mobile-menu" className="fixed inset-x-0 bottom-0 top-[57px] z-20 flex flex-col gap-6 overflow-y-auto bg-white p-4 lg:hidden">
            <Nav onNavigate={() => setMenuOpen(false)} />
            <Account me={me} />
          </div>
        )}

        <main id="main" className="px-4 py-8 sm:px-8 lg:px-12 lg:py-12">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>
    </MeContext.Provider>
  );
}
