import { listAssessments } from "@/server/marks";
import { getSetup } from "@/server/setup";
import { MarksWorkspace } from "./workspace";

export const metadata = { title: "Academic Marks" };

export default async function MarksPage() {
  const [setup, list] = await Promise.all([getSetup(), listAssessments({})]);
  const classes = setup.sections.flatMap((s) => s.subjects.map((sub) => ({ id: sub.sectionSubjectId, label: `Section ${s.name} · ${sub.code} ${sub.name}` })));
  return <MarksWorkspace classes={classes} assessments={list} />;
}
