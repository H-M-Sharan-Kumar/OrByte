import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; busy?: boolean };
export function Button({ variant = "secondary", busy, className, children, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: "bg-ink text-white hover:bg-ink-2 border-ink",
    secondary: "bg-white text-ink border-line hover:bg-side",
    ghost: "bg-transparent text-muted border-transparent hover:bg-side hover:text-ink",
    danger: "bg-white text-bad border-line hover:bg-bad-bg",
  }[variant];
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={cx("inline-flex h-9 items-center justify-center gap-2 rounded-lg border px-3.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50", styles, className)}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ title, action, children, className, pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx("rounded-[10px] border border-line bg-white", className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className={pad ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, icon, hint }: { label: string; value: ReactNode; icon: ReactNode; hint?: string }) {
  return (
    <div className="flex items-start justify-between rounded-[10px] border border-line bg-white p-5">
      <div>
        <p className="text-[13px] text-muted">{label}</p>
        <p className="num mt-2 text-[28px] font-bold leading-none tracking-tight">{value}</p>
        {hint && <p className="mt-2 text-xs text-muted">{hint}</p>}
      </div>
      <span className="grid size-9 place-items-center rounded-lg bg-ink text-white [&>svg]:size-[18px]" aria-hidden>{icon}</span>
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const t = { neutral: "bg-side text-muted border-line", ok: "bg-ok-bg text-ok border-transparent", warn: "bg-warn-bg text-warn border-transparent", bad: "bg-bad-bg text-bad border-transparent", info: "bg-blue-50 text-link border-transparent" }[tone];
  return <span className={cx("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap", t)}>{children}</span>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1.5 text-[13px]", className)}>
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

const control = "h-9 rounded-lg border border-line bg-white px-3 text-[13px] text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none disabled:bg-side";
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, className)} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(control, "pr-8", className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, "h-auto min-h-24 py-2 font-mono text-[13px]", className)} />;

export function Notice({ tone, children }: { tone: "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const map = {
    ok: ["bg-ok-bg text-ok", CheckCircle2], warn: ["bg-warn-bg text-warn", AlertTriangle], bad: ["bg-bad-bg text-bad", XCircle], info: ["bg-side text-ink-2", Info],
  } as const;
  const [cls, Icon] = map[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cx("flex gap-2.5 rounded-lg px-3.5 py-2.5 text-[13px]", cls)}>
      <Icon className="mt-px size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-[15px] font-semibold">{title}</p>
      {children && <p className="max-w-md text-[13px] text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight md:text-[28px]">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export const th = "px-4 py-2.5 text-left text-xs font-medium text-muted bg-side/60 border-b border-line";
export const td = "px-4 py-2.5 border-b border-line align-middle";

export const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
