import { Shell } from "@/components/shell";
import { requireFaculty } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireFaculty();
  return <Shell name={me.name} email={me.email}>{children}</Shell>;
}
