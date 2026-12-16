'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ApiError, post } from '@/lib/api';
import { Alert, Button, Field } from './ui';

const MIN_PASSWORD = 10; // matches the API's Better Auth minPasswordLength

/** Only same-site paths, so a crafted ?next= link cannot send people to another site after sign-in. */
const safeNext = (next?: string) => (next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach OrByte. Check your connection and try again.');

function useSubmit(action: (form: FormData) => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await action(new FormData(e.currentTarget));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return { error, setError, busy, onSubmit };
}

export function LoginForm({ next }: { next?: string }) {
  const { error, busy, onSubmit } = useSubmit(async (f) => {
    await post('/auth/sign-in/email', { email: f.get('email'), password: f.get('password') });
    // Full navigation so the proxy sees the new session cookie.
    window.location.assign(safeNext(next));
  });
  return (
    <form onSubmit={onSubmit} className="grid gap-5" noValidate={false}>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 text-graphite">Use the email your institution registered for you.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      <Field label="Email" id="email" type="email" autoComplete="username" required autoFocus />
      <Field label="Password" id="password" type="password" autoComplete="current-password" required />
      <Button type="submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      <Link href="/forgot-password" className="text-sm text-steel underline underline-offset-4">
        Forgot your password?
      </Link>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const { error, busy, onSubmit } = useSubmit(async (f) => {
    await post('/auth/request-password-reset', { email: f.get('email') });
    setSent(true);
  });
  if (sent)
    return (
      <div className="grid gap-5">
        <h1 className="text-3xl font-semibold tracking-tight">Check your email</h1>
        {/* Same message whether or not the account exists, so the form cannot be used to find accounts. */}
        <p className="text-graphite">If an OrByte account uses that address, we have sent it a link to set a new password. The link expires in an hour.</p>
        <Link href="/login" className="text-sm text-steel underline underline-offset-4">
          Back to sign in
        </Link>
      </div>
    );
  return (
    <form onSubmit={onSubmit} className="grid gap-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Reset your password</h1>
        <p className="mt-1 text-graphite">We will email you a link to set a new one.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      <Field label="Email" id="email" type="email" autoComplete="username" required autoFocus />
      <Button type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Send reset link'}
      </Button>
      <Link href="/login" className="text-sm text-steel underline underline-offset-4">
        Back to sign in
      </Link>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token?: string }) {
  const [done, setDone] = useState(false);
  const { error, setError, busy, onSubmit } = useSubmit(async (f) => {
    const password = String(f.get('password'));
    if (password !== f.get('confirm')) return setError('The two passwords do not match.');
    await post('/auth/reset-password', { newPassword: password, token }).catch((e) => {
      if (e instanceof ApiError && e.status === 400 && /token/i.test(e.message))
        throw new ApiError(400, 'This link has expired or was already used. Ask for a new one from the sign-in page.');
      throw e;
    });
    setDone(true);
  });
  if (!token)
    return (
      <div className="grid gap-5">
        <h1 className="text-3xl font-semibold tracking-tight">This link is not valid</h1>
        <p className="text-graphite">Open the link from your email again, or ask for a new one.</p>
        <Link href="/forgot-password" className="text-sm text-steel underline underline-offset-4">
          Send a new link
        </Link>
      </div>
    );
  if (done)
    return (
      <div className="grid gap-5">
        <h1 className="text-3xl font-semibold tracking-tight">Password set</h1>
        <p className="text-graphite">You can now sign in with your new password.</p>
        <Link href="/login" className="text-sm text-steel underline underline-offset-4">
          Go to sign in
        </Link>
      </div>
    );
  return (
    <form onSubmit={onSubmit} className="grid gap-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Set a new password</h1>
        <p className="mt-1 text-graphite">At least {MIN_PASSWORD} characters.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      <Field label="New password" id="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} required autoFocus />
      <Field label="Confirm new password" id="confirm" type="password" autoComplete="new-password" minLength={MIN_PASSWORD} required />
      <Button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Set password'}
      </Button>
    </form>
  );
}
