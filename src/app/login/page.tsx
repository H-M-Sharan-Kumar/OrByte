import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { currentFaculty } from "@/server/session";
import { LoginForm } from "./form";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  if (await currentFaculty()) redirect("/");
  return (
    <AuthShell title="Sign in to OrByte" subtitle="Mark attendance, enter marks and pull Excel reports, from here or from WhatsApp, on the same records.">
      <LoginForm reset={(await searchParams).reset === "1"} />
      <p className="mt-6 text-center text-[13px] text-muted">
        No account yet? <Link href="/signup" className="font-semibold text-[#4f46e5] hover:underline">Create an account</Link>
      </p>
    </AuthShell>
  );
}
