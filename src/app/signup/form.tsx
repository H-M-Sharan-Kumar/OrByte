"use client";

import { useState } from "react";
import { AuthField, AuthSubmit, authInput, PasswordInput } from "@/components/auth-fields";
import { Notice } from "@/components/ui";
import { api, errorText } from "@/lib/client";

export function SignupForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) return setError("The two passwords do not match.");
    setBusy(true);
    setError("");
    try {
      await api("auth/signup", { body: {
        name: f.get("name"), email: f.get("email"), whatsapp: f.get("whatsapp") || undefined,
        password: f.get("password"), invite: f.get("invite"),
      } });
      window.location.href = "/";
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
      {error && <Notice tone="bad">{error}</Notice>}
      <AuthField id="name" label="Full name">
        <input id="name" name="name" autoComplete="name" required autoFocus minLength={2} maxLength={120} placeholder="Dr. Your Name" className={authInput} />
      </AuthField>
      <AuthField id="email" label="Your email">
        <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@college.edu" className={authInput} />
      </AuthField>
      <AuthField id="whatsapp" label="WhatsApp number" hint="Optional. With country code, for example 919876543210. Needed to use OrByte on WhatsApp and to reset your password.">
        <input id="whatsapp" name="whatsapp" aria-describedby="whatsapp-hint" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="91XXXXXXXXXX" className={authInput} />
      </AuthField>
      <AuthField id="password" label="Password" hint="At least 10 characters.">
        <PasswordInput id="password" name="password" aria-describedby="password-hint" autoComplete="new-password" minLength={10} placeholder="Choose a password" />
      </AuthField>
      <AuthField id="confirm" label="Confirm password">
        <PasswordInput id="confirm" name="confirm" autoComplete="new-password" minLength={10} placeholder="Type it again" />
      </AuthField>
      <AuthField id="invite" label="Invite code">
        <input id="invite" name="invite" autoComplete="off" required placeholder="From your OrByte administrator" className={authInput} />
      </AuthField>
      <AuthSubmit busy={busy}>Create account</AuthSubmit>
    </form>
  );
}
