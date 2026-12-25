import Image from "next/image";
import mark from "@/assets/orbyte-mark.png";
import markWhite from "@/assets/orbyte-mark-white.png";
import { redirect } from "next/navigation";
import { currentFaculty } from "@/server/session";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentFaculty()) redirect("/");
  return (
    <main className="grid min-h-dvh place-items-center bg-[#f1f1fd] px-4 py-8">
      <div className="grid w-full max-w-[960px] overflow-hidden rounded-[28px] bg-white p-3 shadow-[0_30px_80px_-30px_rgb(79_70_229/0.45)] md:grid-cols-2">
        <section aria-hidden className="relative hidden min-h-[520px] flex-col justify-between overflow-hidden rounded-[22px] p-8 text-white md:flex
          bg-[radial-gradient(60%_70%_at_30%_40%,#1a0fa8_0%,transparent_70%),radial-gradient(70%_60%_at_95%_0%,#c38bff_0%,transparent_60%),radial-gradient(60%_60%_at_0%_0%,#8ad8ff_0%,transparent_60%),radial-gradient(80%_60%_at_80%_100%,#e7dcff_0%,transparent_70%),linear-gradient(160deg,#6d7dff,#9c7bff)]">
          <div className="pointer-events-none absolute -left-24 top-1/3 size-80 rounded-full bg-[#1c0ea3] opacity-70 blur-3xl" />
          <Image src={markWhite} alt="" className="relative size-11" priority />
          <div className="relative">
            <p className="text-[15px] text-white/85">Attendance, marks and reports</p>
            <p className="mt-2 text-[28px] font-semibold leading-tight tracking-tight">Your whole class record, on the web and on WhatsApp.</p>
          </div>
        </section>

        <section className="flex flex-col justify-center px-5 py-10 sm:px-12">
          <Image src={mark} alt="OrByte" className="size-9" priority />
          <h1 className="mt-5 text-[30px] font-semibold tracking-tight">Sign in to OrByte</h1>
          <p className="mt-2 max-w-sm text-[13px] text-muted">Mark attendance, enter marks and pull Excel reports, from here or from WhatsApp, on the same records.</p>
          <LoginForm />
          <p className="mt-6 text-center text-[13px] text-muted">No account yet? Your OrByte administrator creates faculty logins.</p>
        </section>
      </div>
    </main>
  );
}
