import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC = ['/login', '/forgot-password', '/reset-password'];

/**
 * Optimistic redirect only: checks that a Better Auth session cookie exists.
 * The API validates the session on every request, so a stale cookie just leads to a 401 and back to /login.
 */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has('better-auth.session_token') || req.cookies.has('__Secure-better-auth.session_token');
  const isPublic = PUBLIC.some((p) => req.nextUrl.pathname.startsWith(p));
  if (!hasSession && !isPublic) {
    const url = new URL('/login', req.url);
    if (req.nextUrl.pathname !== '/') url.searchParams.set('next', req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  if (hasSession && req.nextUrl.pathname === '/login') return NextResponse.redirect(new URL('/', req.url));
  return NextResponse.next();
}

export const config = { matcher: ['/((?!api|_next/static|_next/image|favicon.ico|brand/).*)'] };
