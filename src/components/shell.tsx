"use client";

import { AppIcon, type AppIconName } from "./app-icons";
import { ClipboardCheck, Menu, Search, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import mark from "@/assets/orbyte-mark.png";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { buttonClass, cx } from "./ui";

type Item = { href: string; label: string; icon: AppIconName };
const GROUPS: { label: string; items: Item[] }[] = [
  { label: "Overview", items: [{ href: "/", label: "Dashboard", icon: "dashboard" }, { href: "/timetable", label: "Timetable", icon: "timetable" }] },
  { label: "Academics", items: [{ href: "/attendance", label: "Attendance", icon: "attendance" }, { href: "/marks", label: "Academic Marks", icon: "marks" }, { href: "/students", label: "Students", icon: "students" }] },
  { label: "Records", items: [{ href: "/reports", label: "Excel Reports", icon: "reports" }, { href: "/setup", label: "Academic Setup", icon: "setup" }] },
];

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export function Shell({ name, email, children }: { name: string; email: string; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const signOut = async () => { await api("auth/logout", { method: "POST" }).catch(() => {}); window.location.href = "/login"; };

  const panel = (
    <div className="glass flex w-[248px] shrink-0 flex-col gap-5 overflow-y-auto rounded-[22px] p-3">
      <Link href="/" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-2 pt-1 text-[17px] font-semibold tracking-tight">
        <Image src={mark} alt="" className="size-7" priority />OrByte
      </Link>
      <div className="flex items-center gap-3 rounded-2xl bg-white/70 p-2.5 ring-1 ring-line/70">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#e5ebff] to-[#f6e8f3] text-[13px] font-semibold text-link" aria-hidden>{initials(name)}</span>
        <div className="min-w-0 leading-tight"><p className="truncate text-[14px] font-semibold">{name}</p><p className="truncate text-xs text-muted">{email}</p></div>
      </div>
      {GROUPS.map((g) => (
        <nav key={g.label} aria-label={g.label} className="flex flex-col gap-0.5">
          <p className="px-3 pb-1.5 text-[11px] font-medium text-muted">{g.label}</p>
          {g.items.map(({ href, label, icon }) => (
            <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={active(href) ? "page" : undefined}
              className={cx("flex items-center gap-3 rounded-xl px-2 py-1.5 text-[14px] transition-all",
                active(href) ? "bg-white font-semibold text-ink shadow-[0_1px_2px_rgb(22_24_29/0.06),0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-white/60")}>
              <AppIcon name={icon} />{label}
            </Link>
          ))}
        </nav>
      ))}
      <nav aria-label="Account" className="mt-auto flex flex-col gap-0.5 border-t border-line/80 pt-3">
        <Link href="/settings" onClick={() => setOpen(false)} aria-current={active("/settings") ? "page" : undefined}
          className={cx("flex items-center gap-3 rounded-xl px-2 py-1.5 text-[14px] transition-all",
                active("/settings") ? "bg-white font-semibold text-ink shadow-[0_1px_2px_rgb(22_24_29/0.06),0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-white/60")}><AppIcon name="settings" />Settings</Link>
        <button onClick={signOut} className="flex items-center gap-3 rounded-xl px-2 py-1.5 text-left text-[14px] text-ink-2 transition-all hover:bg-white/60"><AppIcon name="signout" />Sign out</button>
      </nav>
    </div>
  );

  return (
    <div className="min-h-dvh lg:pl-[260px]">
      <aside className="fixed inset-y-3 left-3 z-30 hidden lg:flex">{panel}</aside>
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-white/80 bg-white/70 px-4 py-3 backdrop-blur-xl lg:hidden">
        <button onClick={() => setOpen(true)} className="rounded-lg p-1.5 hover:bg-white" aria-label="Open menu"><Menu className="size-5" /></button>
        <span className="flex items-center gap-2 font-semibold"><Image src={mark} alt="" className="size-5" priority />OrByte</span>
        <span className="w-8" />
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-ink/30 backdrop-blur-sm" onClick={() => setOpen(false)} aria-label="Close menu" />
          <div className="absolute inset-y-3 left-3 flex gap-2">
            {panel}
            <button onClick={() => setOpen(false)} className="glass grid size-10 place-items-center self-start rounded-full" aria-label="Close menu"><X className="size-5" /></button>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-[1320px] px-4 pt-4 md:px-6 lg:pr-6 lg:pl-3">
        <div className="glass flex items-center gap-3 rounded-full p-1.5 pl-4">
          <form action="/students" role="search" className="flex min-w-0 flex-1 items-center gap-2">
            <Search className="size-4 shrink-0 text-muted" aria-hidden />
            <input name="q" placeholder="Search students by name or USN…" aria-label="Search students"
              className="h-9 min-w-0 flex-1 bg-transparent text-[13px] placeholder:text-muted/80 focus:outline-none" />
          </form>
          <Link href="/attendance" className={cx(buttonClass("primary"), "shrink-0")}><ClipboardCheck className="size-4" aria-hidden /><span className="hidden sm:inline">Mark attendance</span></Link>
        </div>
      </div>
      <main className="mx-auto flex max-w-[1320px] flex-col gap-6 px-4 py-6 md:px-6 lg:pr-6 lg:pl-3">{children}</main>
    </div>
  );
}
