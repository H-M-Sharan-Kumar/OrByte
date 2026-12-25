"use client";

import { useState } from "react";
import { Button, Field, Input, Notice } from "@/components/ui";
import { api, errorText } from "@/lib/client";

export function PasswordForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("next") !== f.get("again")) { setError("The new passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      await api("auth/password", { body: { current: f.get("current"), next: f.get("next") } });
      window.location.href = "/login";
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {error && <Notice tone="bad">{error}</Notice>}
      <Field label="Current password"><Input name="current" type="password" autoComplete="current-password" required /></Field>
      <Field label="New password" hint="At least 10 characters. You will be signed out everywhere."><Input name="next" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Field label="Repeat new password"><Input name="again" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <div><Button variant="primary" type="submit" busy={busy}>Change password</Button></div>
    </form>
  );
}
