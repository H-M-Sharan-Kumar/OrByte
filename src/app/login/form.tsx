"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthField, AuthSubmit, authInput, PasswordInput } from "@/components/auth-fields";
import { Notice } from "@/components/ui";
import { api, errorText } from "@/lib/client";

export function LoginForm({ reset }: { reset: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api("auth/login", { body: { email: f.get("email"), password: f.get("password") } });
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next?.startsWith("/") && !next.startsWith("//") ? next : "/";
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-8 flex flex-col gap-5">
      {error && <Notice tone="bad">{error}</Notice>}
      {reset && !error && <Notice tone="ok">Password changed. Sign in with your new password.</Notice>}
      <AuthField id="email" label="Your email">
        <input id="email" name="email" type="email" autoComplete="username" required autoFocus placeholder="you@college.edu" className={authInput} />
      </AuthField>
      <AuthField id="password" label="Password" aside={<Link href="/forgot" className="text-[13px] font-medium text-[#4f46e5] hover:underline">Forgot password?</Link>}>
        <PasswordInput id="password" name="password" autoComplete="current-password" placeholder="Your password" />
      </AuthField>
      <AuthSubmit busy={busy}>Sign in</AuthSubmit>
    </form>
  );
}
