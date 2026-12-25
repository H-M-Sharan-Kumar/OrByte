"use client";

import { useState } from "react";
import { AuthField, AuthSubmit, authInput, PasswordInput } from "@/components/auth-fields";
import { Notice } from "@/components/ui";
import { api, errorText } from "@/lib/client";

export function ResetForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) return setError("The two passwords do not match.");
    setBusy(true);
    setError("");
    try {
      await api("auth/reset", { body: { email: f.get("email"), code: f.get("code"), password: f.get("password") } });
      window.location.href = "/login?reset=1";
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-6 flex flex-col gap-5">
      {error && <Notice tone="bad">{error}</Notice>}
      <AuthField id="email" label="Your email">
        <input id="email" name="email" type="email" autoComplete="username" required autoFocus placeholder="you@college.edu" className={authInput} />
      </AuthField>
      <AuthField id="code" label="Reset code">
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\s*\d{6}\s*" maxLength={8} required placeholder="6-digit code from WhatsApp" className={`${authInput} tracking-[0.3em] placeholder:tracking-normal`} />
      </AuthField>
      <AuthField id="password" label="New password" hint="At least 10 characters.">
        <PasswordInput id="password" name="password" aria-describedby="password-hint" autoComplete="new-password" minLength={10} placeholder="New password" />
      </AuthField>
      <AuthField id="confirm" label="Confirm new password">
        <PasswordInput id="confirm" name="confirm" autoComplete="new-password" minLength={10} placeholder="Type it again" />
      </AuthField>
      <AuthSubmit busy={busy}>Set new password</AuthSubmit>
    </form>
  );
}
