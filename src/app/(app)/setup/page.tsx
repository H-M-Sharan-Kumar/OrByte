import { getSetup } from "@/server/setup";
import { SetupPanel } from "./panel";

export const metadata = { title: "Academic Setup" };

export default async function SetupPage() {
  const s = await getSetup();
  return <SetupPanel setup={{
    years: s.years.map((y) => ({ id: y.id, label: y.label, isCurrent: y.isCurrent })),
    year: s.year && { id: s.year.id, label: s.year.label },
    subjects: s.subjects.map((x) => ({ id: x.id, code: x.code, name: x.name })),
    sections: s.sections.map((x) => ({ id: x.id, name: x.name, usnFrom: x.usnFrom, usnTo: x.usnTo, students: x.students, subjects: x.subjects.map((y) => ({ id: y.id, code: y.code })) })),
  }} />;
}
