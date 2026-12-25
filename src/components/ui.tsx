import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronRight, Info, LayoutGrid, XCircle } from "lucide-react";
import { AppIcon, type AppIconName } from "./app-icons";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

/** "90 ring with bg" from SVG Spinners (MIT, github.com/n3r4zzurr0/svg-spinners), via iconlibrary.io. */
export const Spinner = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className ?? "size-4"}>
    <path d="M12,1A11,11,0,1,0,23,12,11,11,0,0,0,12,1Zm0,19a8,8,0,1,1,8-8A8,8,0,0,1,12,20Z" opacity=".25" />
    <path d="M10.14,1.16a11,11,0,0,0-9,8.92A1.59,1.59,0,0,0,2.46,12,1.52,1.52,0,0,0,4.11,10.7a8,8,0,0,1,6.66-6.61A1.42,1.42,0,0,0,12,2.69h0A1.57,1.57,0,0,0,10.14,1.16Z">
      <animateTransform attributeName="transform" dur="0.75s" repeatCount="indefinite" type="rotate" values="0 12 12;360 12 12" />
    </path>
  </svg>
);
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; busy?: boolean };
export const buttonClass = (variant: BtnProps["variant"] = "secondary") => cx(
  "inline-flex h-9 items-center justify-center gap-2 rounded-full border px-4 text-[13px] font-medium transition-all disabled:cursor-not-allowed disabled:opacity-50",
  {
    primary: "bg-ink text-white border-ink shadow-[0_6px_16px_-8px_rgb(22_24_29/0.6)] hover:bg-ink-2",
    secondary: "bg-white/85 text-ink border-white shadow-[0_1px_2px_rgb(22_24_29/0.06),0_0_0_1px_var(--color-line)] hover:bg-white",
    ghost: "bg-transparent text-muted border-transparent hover:bg-white/70 hover:text-ink",
    danger: "bg-white/85 text-bad border-white shadow-[0_0_0_1px_var(--color-line)] hover:bg-bad-bg",
  }[variant],
);
export function Button({ variant = "secondary", busy, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={cx(buttonClass(variant), className)}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Card({ title, icon, action, children, className, pad = true }: { title?: ReactNode; icon?: AppIconName; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx("glass rounded-[20px]", className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          <h2 className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">{icon && <AppIcon name={icon} />}{title}</h2>
          {action}
        </header>
      )}
      <div className={pad ? "p-5" : "pb-2"}>{children}</div>
    </section>
  );
}

/** Small pastel area chart for KPI cards. Values are drawn as given; nothing is smoothed or invented. */
export function Sparkline({ values, color = "#22b07d", label }: { values: number[]; color?: string; label: string }) {
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const w = 120, h = 48, max = Math.max(...values) || 1, step = w / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 4 - (v / max) * (h - 10)).toFixed(1)}`);
  const id = `g${color.slice(1)}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-[104px] shrink-0" role="img" aria-label={label}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill={`url(#${id})`} />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Delta({ value, suffix = "%" }: { value: number | null; suffix?: string }) {
  if (value === null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cx("num inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold", up ? "bg-ok-bg text-ok" : "bg-bad-bg text-bad")}>
      <Icon className="size-3" aria-hidden />{up ? "+" : ""}{value}{suffix}
    </span>
  );
}

export function Stat({ label, value, icon, hint, delta, spark, color }: {
  label: string; value: ReactNode; icon?: AppIconName; hint?: ReactNode; delta?: ReactNode; spark?: number[]; color?: string;
}) {
  return (
    <div className="glass relative flex min-h-[132px] flex-col justify-between overflow-hidden rounded-[20px] p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="flex items-center gap-2.5 text-[13px] font-medium text-ink-2">{icon && <AppIcon name={icon} size="md" />}{label}</p>
        {delta}
      </div>
      <div>
        <div className="flex items-end justify-between gap-2">
          <p className="num text-[30px] font-medium leading-none tracking-tight">{value}</p>
          {spark && <Sparkline values={spark} color={color} label={`${label}, last ${spark.length} days`} />}
        </div>
        {hint && <p className="mt-2 text-xs text-muted">{hint}</p>}
      </div>
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const t = { neutral: "bg-side text-muted", ok: "bg-ok-bg text-ok", warn: "bg-warn-bg text-warn", bad: "bg-bad-bg text-bad", info: "bg-[#e8edff] text-brand" }[tone];
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", t)}>{children}</span>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1.5 text-[13px]", className)}>
      <span className="font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

const control = "h-10 rounded-xl border border-line bg-white/80 px-3.5 text-[13px] text-ink placeholder:text-muted/70 transition-colors focus:border-brand/50 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand/10 disabled:bg-side";
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, className)} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(control, "pr-8", className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(control, "h-auto min-h-24 py-2.5 font-mono text-[13px]", className)} />;

export function Notice({ tone, children }: { tone: "ok" | "warn" | "bad" | "info"; children: ReactNode }) {
  const map = {
    ok: ["bg-ok-bg text-ok", CheckCircle2], warn: ["bg-warn-bg text-warn", AlertTriangle], bad: ["bg-bad-bg text-bad", XCircle], info: ["bg-white/70 text-ink-2 ring-1 ring-line", Info],
  } as const;
  const [cls, Icon] = map[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cx("flex gap-2.5 rounded-2xl px-4 py-3 text-[13px]", cls)}>
      <Icon className="mt-px size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Empty({ title, children, action, icon = "empty" }: { title: string; children?: ReactNode; action?: ReactNode; icon?: AppIconName }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <AppIcon name={icon} size="lg" className="mb-1" />
      <p className="text-[15px] font-semibold">{title}</p>
      {children && <p className="max-w-md text-[13px] text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, description, actions, icon }: { title: string; description?: string; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <LayoutGrid className="size-3.5" aria-hidden />OrByte<ChevronRight className="size-3" aria-hidden /><span className="font-medium text-ink-2">{title}</span>
        </p>
        <div className="mt-2 flex items-center gap-3">{icon}<h1 className="text-[32px] font-normal leading-tight tracking-[-0.03em] md:text-[40px]">{title}</h1></div>
        {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export const th = "px-4 py-3 text-left text-xs font-medium text-muted border-b border-line/80";
export const td = "px-4 py-3 border-b border-line/60 align-middle";

export const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
