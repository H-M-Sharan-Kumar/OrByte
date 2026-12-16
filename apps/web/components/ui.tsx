import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

/** Text wordmark (FRONTEND_DECISIONS §6.1): black "OrByte" with a small mark; the mark turns ink on orange surfaces. */
export function Wordmark({ onOrange = false, className = '' }: { onOrange?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-xl font-bold tracking-tight text-ink ${className}`}>
      <span aria-hidden className={`size-3 rounded-[3px] ${onOrange ? 'bg-ink' : 'bg-orange'}`} />
      OrByte
    </span>
  );
}

/** Primary action: black text on orange (≈6.5:1); white-on-orange fails AA at this size. */
export function Button({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex h-11 items-center justify-center rounded-control bg-orange px-5 font-semibold text-ink transition-colors hover:bg-orange-light disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
    />
  );
}

export function Field({ label, id, hint, ...props }: { label: string; id: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        name={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="h-11 rounded-control border border-grey-300 bg-white px-3 text-base placeholder:text-grey-400 focus-visible:border-steel"
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-graphite">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Red is reserved for errors, but red text on white is only ≈4.4:1, so the message stays ink with a red rule. */
export function Alert({ tone = 'error', children }: { tone?: 'error' | 'info'; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-control border-l-4 px-4 py-3 text-sm ${tone === 'error' ? 'border-red bg-red/5' : 'border-steel bg-sky/40'}`}
    >
      {children}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-card border border-grey-200 bg-white">
      {/* shortcut: gradient stands in for the owner's licensed photo (FRONTEND_DECISIONS §6.4); swap in next/image when it arrives. */}
      <div aria-hidden className="h-28 bg-linear-to-br from-orange to-orange-light" />
      <div className="p-6">
        <p className="font-serif text-2xl">{title}</p>
        {children && <div className="mt-2 text-graphite">{children}</div>}
      </div>
    </div>
  );
}
