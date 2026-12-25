import { z } from "zod";
import { db } from "@/db";
import { requireFaculty } from "@/server/session";
import { recentReports } from "@/server/reports";
import { getSetup } from "@/server/setup";
import { ReportBuilder } from "./builder";

export const metadata = { title: "Excel Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ student?: string }> }) {
  const me = await requireFaculty();
  const { student } = await searchParams;
  const [setup, jobs] = await Promise.all([getSetup(), recentReports(me.id)]);
  const preset = student && z.uuid().safeParse(student).success
    ? await db.query.students.findFirst({ where: (s, { eq }) => eq(s.id, student), columns: { id: true, usn: true, name: true, sectionId: true } })
    : undefined;
  return (
    <ReportBuilder
      sections={setup.sections.map((s) => ({ id: s.id, name: s.name }))}
      subjects={setup.subjects.map((s) => ({ id: s.id, label: `${s.code} ${s.name}` }))}
      preset={preset ?? null}
      jobs={jobs.map((j) => ({ ...j, request: j.request as { type: string; scope: string }, createdAt: j.createdAt.toISOString() }))}
    />
  );
}
