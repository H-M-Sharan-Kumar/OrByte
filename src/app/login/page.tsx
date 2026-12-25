import { redirect } from "next/navigation";
import { currentFaculty } from "@/server/session";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentFaculty()) redirect("/");
  return (
    <main className="grid min-h-dvh place-items-center bg-side px-4">
      <div className="w-full max-w-[380px] rounded-[10px] border border-line bg-white p-7">
        <p className="text-xl font-bold">OrByte</p>
        <p className="mt-1 text-[13px] text-muted">Sign in to your faculty workspace.</p>
        <LoginForm />
      </div>
    </main>
  );
}
