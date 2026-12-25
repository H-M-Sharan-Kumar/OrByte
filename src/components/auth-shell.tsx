import Image from "next/image";
import mark from "@/assets/orbyte-mark.png";
import markWhite from "@/assets/orbyte-mark-white.png";
import { ExcelIcon, WhatsAppIcon } from "./brand";

/** Full-screen split layout shared by sign-in, forgot password and create account. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-white p-3">
      <div className="grid min-h-[calc(100dvh-1.5rem)] w-full md:grid-cols-2">
        <section aria-hidden className="relative hidden flex-col justify-between overflow-hidden rounded-[24px] p-10 text-white md:flex lg:p-14
          bg-[radial-gradient(60%_70%_at_30%_40%,#1a0fa8_0%,transparent_70%),radial-gradient(70%_60%_at_95%_0%,#c38bff_0%,transparent_60%),radial-gradient(60%_60%_at_0%_0%,#8ad8ff_0%,transparent_60%),radial-gradient(80%_60%_at_80%_100%,#e7dcff_0%,transparent_70%),linear-gradient(160deg,#6d7dff,#9c7bff)]">
          <div className="pointer-events-none absolute -left-24 top-1/3 size-80 rounded-full bg-[#1c0ea3] opacity-70 blur-3xl" />
          <Image src={markWhite} alt="" className="relative size-12" priority />
          <div className="relative max-w-xl">
            <p className="text-[16px] text-white/85">Attendance, marks and reports</p>
            <p className="mt-3 text-[32px] font-semibold leading-tight tracking-tight lg:text-[44px]">Your whole class record, on the web and on WhatsApp.</p>
            <div className="mt-6 flex flex-wrap gap-2 text-[13px] font-medium">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/90 px-3 py-1.5 text-ink shadow-sm"><WhatsAppIcon />Works on WhatsApp</span>
              <span className="inline-flex items-center gap-2 rounded-full bg-white/90 px-3 py-1.5 text-ink shadow-sm"><ExcelIcon />Excel reports</span>
            </div>
          </div>
        </section>

        <section className="mx-auto flex w-full max-w-[460px] flex-col justify-center px-5 py-10 sm:px-8">
          <Image src={mark} alt="OrByte" className="size-9" priority />
          <h1 className="mt-5 text-[30px] font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 max-w-sm text-[13px] text-muted">{subtitle}</p>
          {children}
        </section>
      </div>
    </main>
  );
}
