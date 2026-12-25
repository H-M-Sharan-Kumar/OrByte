/** Turns what a teacher typed (full USN or last three digits) into students of ONE roster. Never guesses. */

export type RosterStudent = { id: string; usn: string; name: string };
export type Issue = {
  type: "unmatched" | "ambiguous" | "duplicate" | "conflict" | "unclear";
  token: string;
  message: string;
  blocking: boolean;
};

export const normalizeUsn = (raw: string) => raw.replace(/\s+/g, "").toUpperCase();
export const suffix = (usn: string) => usn.slice(-3);

export type Match = { student: RosterStudent } | { problem: "unmatched" | "ambiguous"; message: string };

export function matcher(roster: RosterStudent[]) {
  const byUsn = new Map(roster.map((s) => [s.usn, s]));
  const bySuffix = Map.groupBy(roster, (s) => suffix(s.usn));
  return (raw: string): Match => {
    const token = normalizeUsn(raw);
    const exact = byUsn.get(token);
    if (exact) return { student: exact };
    if (!/^\d{3}$/.test(token)) {
      return {
        problem: "unmatched",
        message: /^\d+$/.test(token) ? `${raw}: use exactly three digits, for example 006` : `${raw} is not in this section`,
      };
    }
    const found = bySuffix.get(token) ?? [];
    if (found.length === 1) return { student: found[0] };
    return found.length
      ? { problem: "ambiguous", message: `${token} matches ${found.map((s) => s.usn).join(" and ")}; use the full USN` }
      : { problem: "unmatched", message: `${token} is not in this section` };
  };
}

export type Status = "present" | "absent";
export type AttendanceInput = { present: string[]; absent: string[]; unclear?: { token: string; note: string }[] };

export function resolveAttendance(roster: RosterStudent[], input: AttendanceInput) {
  const match = matcher(roster);
  const marks = new Map<string, Status>();
  const conflicted = new Set<string>();
  const issues: Issue[] = [];
  for (const status of ["present", "absent"] as const) {
    for (const token of input[status]) {
      const m = match(token);
      if ("problem" in m) {
        issues.push({ type: m.problem, token, message: m.message, blocking: true });
        continue;
      }
      const { id, usn } = m.student;
      const before = marks.get(id);
      if (before && before !== status) {
        if (!conflicted.has(id)) {
          issues.push({ type: "conflict", token, message: `${suffix(usn)} is listed as both Present and Absent`, blocking: true });
        }
        conflicted.add(id);
      } else if (before) {
        issues.push({ type: "duplicate", token, message: `${suffix(usn)} is listed twice as ${status}; counted once`, blocking: false });
      }
      marks.set(id, status);
    }
  }
  for (const { token, note } of input.unclear ?? []) {
    issues.push({ type: "unclear", token, message: `${token || "A row"}: ${note}`, blocking: true });
  }
  for (const id of conflicted) marks.delete(id);
  return { marks, issues, conflicted };
}

export type MarkRow = { token: string; score: string };

export function resolveMarks(roster: RosterStudent[], rows: MarkRow[], maxMarks: number) {
  const match = matcher(roster);
  const accepted = new Map<string, number>();
  const rejected: { token: string; score: string; message: string }[] = [];
  const seen = new Map<string, MarkRow>();
  for (const row of rows) {
    const reject = (message: string) => rejected.push({ ...row, message });
    const m = match(row.token);
    if ("problem" in m) {
      reject(m.message);
      continue;
    }
    const earlier = seen.get(m.student.id);
    if (earlier) {
      // Two scores for one student: neither can be trusted, so both go back to the teacher.
      if (accepted.delete(m.student.id)) rejected.push({ ...earlier, message: `${suffix(m.student.usn)} is entered more than once` });
      reject(`${suffix(m.student.usn)} is entered more than once`);
      continue;
    }
    seen.set(m.student.id, row);
    const text = row.score.trim();
    if (!/^-?\d+(\.\d+)?$/.test(text)) reject(`"${text}" is not a number`);
    else if (Number(text) < 0) reject("Marks cannot be negative");
    else if (Number(text) > maxMarks) reject(`${text} is more than the maximum of ${maxMarks}`);
    else if (!/^\d+(\.\d{1,2})?$/.test(text)) reject("Use at most two decimal places");
    else accepted.set(m.student.id, Number(text));
  }
  return { accepted, rejected };
}
