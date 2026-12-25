import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { Notice } from "@/components/ui";
import { currentFaculty } from "@/server/session";
import { SignupForm } from "./form";

export const metadata = { title: "Create an account" };
export const dynamic = "force-dynamic";

export default async function SignupPage() {
  if (await currentFaculty()) redirect("/");
  const open = !!process.env.ORBYTE_INVITE_CODE;
  return (
    <AuthShell title="Create your account" subtitle="For faculty of this institution. You need the invite code from your OrByte administrator.">
      {open ? <SignupForm /> : (
        <div className="mt-8"><Notice tone="info">Sign-up is turned off. Ask your OrByte administrator to create your account.</Notice></div>
      )}
      <p className="mt-6 text-center text-[13px] text-muted">
        Already have an account? <Link href="/login" className="font-semibold text-[#4f46e5] hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  );
}
