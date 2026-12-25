"use client";

import { useState } from "react";
import { Button, Field, Input, Notice } from "@/components/ui";
import { api, errorText } from "@/lib/client";

export function LoginForm() {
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
    <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
      {error && <Notice tone="bad">{error}</Notice>}
      <Field label="Email"><Input name="email" type="email" autoComplete="username" required autoFocus /></Field>
      <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
      <Button variant="primary" type="submit" busy={busy}>Sign in</Button>
    </form>
  );
}
