import { AppIcon } from "@/components/app-icons";
import Link from "next/link";
import { Badge, Button, Card, Empty, Input, PageHeader, Select, pct, td, th } from "@/components/ui";
import { getSetup } from "@/server/setup";
import { listStudents } from "@/server/students";

export const metadata = { title: "Students" };

export default async function StudentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const setup = await getSetup();
  const sectionId = setup.sections.some((s) => s.id === sp.section) ? sp.section : undefined;
  const q = sp.q?.slice(0, 60).trim() || undefined;
  const list = await listStudents({ sectionId, q, includeInactive: sp.inactive === "1" });

  return (
    <>
      <PageHeader title="Students" icon={<AppIcon name="students" size="lg" />} description="Search by name, full USN or the last digits of the USN." />
      <Card pad={false}>
        <form className="flex flex-wrap items-end gap-3 border-b border-line p-4" role="search">
          <Input name="q" defaultValue={q} placeholder="Search students" aria-label="Search students" className="min-w-56 flex-1" />
          <Select name="section" defaultValue={sectionId ?? ""} aria-label="Section">
            <option value="">All sections</option>{setup.sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" name="inactive" value="1" defaultChecked={sp.inactive === "1"} /> Include inactive</label>
          <Button type="submit">Apply</Button>
        </form>
        {list.length === 0 ? (
          <Empty title={q || sectionId ? "No students match" : "No students yet"} action={!q && !sectionId ? <Link className="text-link" href="/setup">Add students in Academic Setup</Link> : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr><th className={th}>USN</th><th className={th}>Name</th><th className={th}>Section</th><th className={`${th} text-right`}>Attendance</th><th className={th}><span className="sr-only">Open</span></th></tr></thead>
              <tbody>{list.map((s) => (
                <tr key={s.id} className="hover:bg-side/60">
                  <td className={`${td} num font-medium`}>{s.usn}</td>
                  <td className={td}>{s.name}{!s.active && <span className="ml-2"><Badge>inactive</Badge></span>}</td>
                  <td className={td}>{s.sectionName}</td>
                  <td className={`${td} num text-right`}>{pct(s.attendance.percent)}<span className="text-muted"> ({s.attendance.present}/{s.attendance.present + s.attendance.absent})</span></td>
                  <td className={`${td} text-right`}><Link className="text-link" href={`/students/${s.id}`}>Open record</Link></td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
