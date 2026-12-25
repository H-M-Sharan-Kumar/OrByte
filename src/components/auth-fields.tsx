"use client";

import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useState } from "react";

export const authInput = "h-12 w-full rounded-xl border border-[#d6d6e0] bg-white px-4 text-[14px] text-ink placeholder:text-muted/60 transition focus:border-[#4f46e5] focus:outline-none focus:ring-4 focus:ring-[#4f46e5]/15";

/** Label, optional link beside it, the field (its id must equal `id`), and a hint under it. */
export function AuthField({ id, label, aside, hint, children }: { id: string; label: string; aside?: React.ReactNode; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[14px] font-medium">{label}</label>{aside}
      </div>
      {children}
      {hint && <p id={`${id}-hint`} className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function PasswordInput(props: { id: string; name: string; placeholder: string; autoComplete: string; minLength?: number; "aria-describedby"?: string }) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative">
      <input {...props} type={show ? "text" : "password"} required className={`${authInput} pr-12`} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
        className="absolute inset-y-0 right-2 my-auto grid size-9 place-items-center rounded-lg text-muted hover:bg-side hover:text-ink">
        {show ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
      </button>
    </span>
  );
}

export function AuthSubmit({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <button type="submit" disabled={busy} aria-busy={busy || undefined}
      className="mt-2 inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#4f46e5] text-[14px] font-semibold text-white shadow-[0_12px_24px_-10px_rgb(79_70_229/0.8)] transition hover:bg-[#4338ca] disabled:opacity-60">
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{children}
    </button>
  );
}
