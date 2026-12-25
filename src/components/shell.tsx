"use client";

import { BookOpenCheck, CalendarDays, ClipboardCheck, FileSpreadsheet, LayoutGrid, LogOut, Menu, Settings, SlidersHorizontal, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { cx } from "./ui";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutGrid },
  { href: "/timetable", label: "Timetable", icon: CalendarDays },
  { href: "/attendance", label: "Attendance", icon: ClipboardCheck },
  { href: "/marks", label: "Academic Marks", icon: BookOpenCheck },
  { href: "/students", label: "Students", icon: Users },
  { href: "/reports", label: "Excel Reports", icon: FileSpreadsheet },
  { href: "/setup", label: "Academic Setup", icon: SlidersHorizontal },
];

export function Shell({ name, email, children }: { name: string; email: string; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const link = (href: string, label: string, Icon: typeof LayoutGrid) => (
    <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={active(href) ? "page" : undefined}
      className={cx("flex items-center gap-3 rounded-lg px-3 py-2 text-[14px] transition-colors", active(href) ? "bg-white font-semibold text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-white/70")}>
      <Icon className="size-[18px] stroke-[1.6]" aria-hidden />{label}
    </Link>
  );
  const signOut = async () => { await api("auth/logout", { method: "POST" }).catch(() => {}); window.location.href = "/login"; };

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center gap-3 px-1 pt-1">
        <span className="grid size-9 place-items-center rounded-lg bg-ink text-white" aria-hidden><LayoutGrid className="size-[18px]" /></span>
        <div className="leading-tight"><p className="text-[16px] font-bold">OrByte</p><p className="text-xs text-muted">Faculty workspace</p></div>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1">{NAV.map((n) => link(n.href, n.label, n.icon))}</nav>
      <div className="mt-auto flex flex-col gap-1 border-t border-line pt-4">
        {link("/settings", "Settings", Settings)}
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="min-w-0 leading-tight"><p className="truncate text-[13px] font-semibold">{name}</p><p className="truncate text-xs text-muted">{email}</p></div>
          <button onClick={signOut} className="rounded-md p-1.5 text-muted hover:bg-white hover:text-ink" aria-label="Sign out" title="Sign out"><LogOut className="size-4" /></button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:pl-[240px]">
      <aside className="fixed inset-y-0 left-0 hidden w-[240px] border-r border-line bg-side lg:block">{sidebar}</aside>
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-white px-4 py-3 lg:hidden">
        <button onClick={() => setOpen(true)} className="rounded-md p-1.5 hover:bg-side" aria-label="Open menu"><Menu className="size-5" /></button>
        <span className="font-bold">OrByte</span>
        <span className="w-8" />
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-ink/30" onClick={() => setOpen(false)} aria-label="Close menu" />
          <aside className="absolute inset-y-0 left-0 w-[260px] bg-side">
            <button onClick={() => setOpen(false)} className="absolute right-3 top-4 rounded-md p-1.5 hover:bg-white" aria-label="Close menu"><X className="size-5" /></button>
            {sidebar}
          </aside>
        </div>
      )}
      <main className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8">{children}</main>
    </div>
  );
}
