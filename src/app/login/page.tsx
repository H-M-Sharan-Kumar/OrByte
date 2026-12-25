import Image from "next/image";
import markWhite from "@/assets/orbyte-mark-white.png";
import { redirect } from "next/navigation";
import { currentFaculty } from "@/server/session";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentFaculty()) redirect("/");
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="glass w-full max-w-[400px] rounded-[24px] p-8">
        <p className="flex items-center gap-2.5 text-xl font-semibold"><span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-[#5b7cff] to-[#2b46e0] " aria-hidden><Image src={markWhite} alt="" className="size-5" priority /></span>OrByte</p>
        <p className="mt-1 text-[13px] text-muted">Sign in to your faculty workspace.</p>
        <LoginForm />
      </div>
    </main>
  );
}
