"use client";

import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useState } from "react";
import { Notice } from "@/components/ui";
import { api, errorText } from "@/lib/client";

const input = "h-12 w-full rounded-xl border border-[#d6d6e0] bg-white px-4 text-[14px] text-ink placeholder:text-muted/60 transition focus:border-[#4f46e5] focus:outline-none focus:ring-4 focus:ring-[#4f46e5]/15";

export function LoginForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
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
      <label className="flex flex-col gap-2">
        <span className="text-[14px] font-medium">Your email</span>
        <input name="email" type="email" autoComplete="username" required autoFocus placeholder="you@college.edu" className={input} />
      </label>
      <label className="flex flex-col gap-2">
        <span className="text-[14px] font-medium">Password</span>
        <span className="relative">
          <input name="password" type={show ? "text" : "password"} autoComplete="current-password" required placeholder="Your password" className={`${input} pr-12`} />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
            className="absolute inset-y-0 right-2 my-auto grid size-9 place-items-center rounded-lg text-muted hover:bg-side hover:text-ink">
            {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
          </button>
        </span>
      </label>
      <button type="submit" disabled={busy} aria-busy={busy || undefined}
        className="mt-2 inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#4f46e5] text-[14px] font-semibold text-white shadow-[0_12px_24px_-10px_rgb(79_70_229/0.8)] transition hover:bg-[#4338ca] disabled:opacity-60">
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Sign in
      </button>
    </form>
  );
}
