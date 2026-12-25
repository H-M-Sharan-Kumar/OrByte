import { AppIcon } from "@/components/app-icons";
import { desc, sql } from "drizzle-orm";
import { type Brand, BrandLogo } from "@/components/brand";
import { Badge, Card, Empty, PageHeader, td, th } from "@/components/ui";
import { db } from "@/db";
import { integrationErrors } from "@/db/schema";
import { requireFaculty } from "@/server/session";
import { visionConfigured } from "@/server/vision";
import { PasswordForm } from "./password";

export const metadata = { title: "Settings" };

const mask = (n: string) => (n.length > 4 ? `${"•".repeat(n.length - 4)}${n.slice(-4)}` : n);

export default async function SettingsPage() {
  const me = await requireFaculty();
  const outbox = await db.execute<{ status: string; n: number }>(sql`select status, count(*)::int as n from wa_outbox where created_at > now() - interval '7 days' group by status`);
  const errors = await db.select().from(integrationErrors).orderBy(desc(integrationErrors.createdAt)).limit(10);
  const env = process.env;
  const reader: Brand = env.GEMINI_API_KEY ? "gemini" : env.ANTHROPIC_API_KEY ? "claude" : "gemini"; // Gemini is used first when both are set
  const checks: [string, boolean, string, Brand][] = [
    ["WhatsApp app secret", !!env.WHATSAPP_APP_SECRET, "WHATSAPP_APP_SECRET: verifies that webhooks really come from Meta", "whatsapp"],
    ["WhatsApp verify token", !!env.WHATSAPP_VERIFY_TOKEN, "WHATSAPP_VERIFY_TOKEN: used once when registering the webhook", "whatsapp"],
    ["WhatsApp phone number ID", !!env.WHATSAPP_PHONE_NUMBER_ID, "WHATSAPP_PHONE_NUMBER_ID: ignores messages sent to other numbers", "whatsapp"],
    ["n8n service token", (env.ORBYTE_SERVICE_TOKEN?.length ?? 0) >= 32, "ORBYTE_SERVICE_TOKEN: at least 32 characters, shared with n8n", "n8n"],
    ["Attendance photo reading", visionConfigured(), "GEMINI_API_KEY or ANTHROPIC_API_KEY: without it photos are kept and entered by hand", reader],
  ];
  const tz = env.APP_TIMEZONE || "Asia/Kolkata";

  return (
    <>
      <PageHeader title="Settings" icon={<AppIcon name="settings" size="lg" />} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card icon="account" title="Your account">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-[13px] [&>dd]:break-words">
            <dt className="text-muted">Name</dt><dd>{me.name}</dd>
            <dt className="text-muted">Email</dt><dd>{me.email}</dd>
            <dt className="text-muted">WhatsApp number</dt><dd className="num">{me.whatsappNumber ? mask(me.whatsappNumber) : <span className="text-muted">Not set yet. Ask the OrByte administrator to add it.</span>}</dd>
          </dl>
          <p className="mt-3 text-xs text-muted">Only this WhatsApp number can use the OrByte assistant. Messages from any other number are ignored.</p>
        </Card>
        <Card icon="password" title="Change password"><PasswordForm /></Card>
      </div>

      <Card icon="plug" title="Integrations" pad={false}>
        <ul className="divide-y divide-line">{checks.map(([label, ok, help, logo]) => (
          <li key={label} className="flex items-center justify-between gap-4 px-5 py-3 text-[13px]">
            <div className="flex min-w-0 items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-xl bg-side"><BrandLogo name={logo} className="size-5" /></span><div className="min-w-0"><p className="font-medium">{label}</p><p className="break-words text-xs text-muted">{help}</p></div></div>
            <span className="shrink-0">{ok ? <Badge tone="ok">Configured</Badge> : <Badge tone="warn">Not configured</Badge>}</span>
          </li>))}
        </ul>
        <p className="border-t border-line px-5 py-3 text-xs text-muted">
          WhatsApp messages in the last 7 days: {outbox.rows.length ? outbox.rows.map((r) => `${r.n} ${r.status}`).join(" · ") : "none"}
        </p>
      </Card>

      <Card icon="alert" title="Recent integration problems" pad={false}>
        {errors.length === 0 ? <Empty title="No problems recorded" /> : (
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr><th className={th}>When</th><th className={th}>Where</th><th className={th}>Message</th></tr></thead>
            <tbody>{errors.map((e) => (
              <tr key={e.id}><td className={`${td} num whitespace-nowrap`}>{e.createdAt.toLocaleString("en-IN", { timeZone: tz, dateStyle: "medium", timeStyle: "short" })}</td>
                <td className={td}>{e.origin}</td><td className={td}>{e.message}</td></tr>))}
            </tbody></table></div>
        )}
      </Card>
    </>
  );
}
