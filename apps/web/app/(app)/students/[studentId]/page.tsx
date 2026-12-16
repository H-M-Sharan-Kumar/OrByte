'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type StudentDetail = {
  id: string;
  usn: string;
  name: string;
  email: string | null;
  enrollment: { status: 'ACTIVE' | 'WITHDRAWN'; section: { semesterNumber: number; name: string; department: { code: string; name: string } } } | null;
  groups: { id: string; name: string; kind: 'SECTION' | 'BATCH' | 'ELECTIVE' }[];
  attendance: { allocationId: string; subject: { code: string; name: string }; group: string; present: number; held: number; percentage: number }[];
};

const kindLabel = { SECTION: 'Section', BATCH: 'Lab batch', ELECTIVE: 'Elective' } as const;

export default function StudentPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<StudentDetail>(`/students/${studentId}`)
      .then(setStudent)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load this student.'));
  }, [studentId]);

  return (
    <div className="grid gap-8">
      <Link href="/students" className="text-sm font-medium text-steel underline underline-offset-4">
        ← Students
      </Link>
      {error && <Alert>{error}</Alert>}
      {!student && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {student && (
        <>
          <header>
            <p className="tabular text-graphite">{student.usn}</p>
            <h1 className="mt-1 text-4xl font-semibold tracking-tight text-navy">{student.name}</h1>
            {student.enrollment && (
              <p className="mt-1 text-graphite">
                {student.enrollment.section.department.name} · Semester {student.enrollment.section.semesterNumber} · Section {student.enrollment.section.name}
                {student.enrollment.status === 'WITHDRAWN' && ' · Withdrawn'}
              </p>
            )}
          </header>

          <dl className="grid gap-4 rounded-card border border-grey-200 bg-white p-5 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-graphite">Email</dt>
              <dd>
                {student.email ? (
                  <a href={`mailto:${student.email}`} className="text-steel underline underline-offset-4">
                    {student.email}
                  </a>
                ) : (
                  'Not recorded'
                )}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-graphite">Lab batches and electives</dt>
              <dd>{student.groups.length ? student.groups.map((g) => `${g.name} (${kindLabel[g.kind]})`).join(', ') : 'None this term'}</dd>
            </div>
          </dl>

          <section aria-labelledby="attendance-heading" className="grid gap-4">
            <h2 id="attendance-heading" className="text-xl font-semibold">
              Attendance in your classes
            </h2>
            {student.attendance.length === 0 ? (
              <p className="text-graphite">No attendance has been taken for this student in your classes yet.</p>
            ) : (
              <table className="w-full overflow-hidden rounded-card border border-grey-200 bg-white text-left">
                <thead className="bg-grey-150 text-sm">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Subject
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Attended
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      %
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-grey-200">
                  {student.attendance.map((a) => (
                    <tr key={a.allocationId}>
                      <th scope="row" className="px-4 py-3 text-left font-normal">
                        <span className="font-medium">{a.subject.name}</span>
                        <span className="block text-sm text-graphite">
                          {a.subject.code} · {a.group}
                        </span>
                      </th>
                      <td className="tabular px-4 py-3 text-right">
                        {a.present}/{a.held}
                      </td>
                      <td className="tabular px-4 py-3 text-right font-semibold">{a.percentage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
