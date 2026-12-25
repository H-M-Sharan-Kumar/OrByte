import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { WhatsAppIcon } from "@/components/brand";
import { ResetForm } from "./form";

export const metadata = { title: "Reset password" };

export default function ForgotPage() {
  return (
    <AuthShell title="Reset your password" subtitle="Your reset code comes on WhatsApp, to the number linked to your OrByte account.">
      <ol className="mt-6 flex flex-col gap-2 rounded-2xl bg-side px-4 py-3 text-[13px] text-ink-2">
        <li className="flex gap-2"><WhatsAppIcon className="mt-0.5" /><span><span className="font-semibold">1.</span> From your registered WhatsApp number, send <span className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-ink">PASSWORD</span> to the OrByte WhatsApp number.</span></li>
        <li className="pl-6"><span className="font-semibold">2.</span> Enter the 6-digit code it replies with, and choose a new password.</li>
      </ol>
      <ResetForm />
      <p className="mt-6 text-center text-[13px] text-muted">
        Remembered it? <Link href="/login" className="font-semibold text-[#4f46e5] hover:underline">Back to sign in</Link>
      </p>
      <p className="mt-2 text-center text-xs text-muted">No WhatsApp number on your account? Ask your OrByte administrator to reset it.</p>
    </AuthShell>
  );
}
