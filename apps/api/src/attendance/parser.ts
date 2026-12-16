export type Mode = 'ABSENT' | 'PRESENT';

export interface RosterStudent {
  id: string;
  usn: string; // canonical full USN
  name: string;
}

export interface ParseResult {
  mode: Mode;
  /** Students named in the list (they get `mode`; the rest of the roster gets the opposite). */
  listedIds: string[];
  unmatched: string[]; // tokens that match nobody in this roster (incl. other sections' USNs)
  duplicates: string[]; // tokens naming a student already listed
  ambiguous: string[]; // suffixes matching more than one roster student: full USN required
  invalid: string[]; // tokens that are neither a 3-character suffix nor a USN, e.g. "6"
  errors: string[]; // problems with the whole input
}

const HEADER = /^\s*(ABSENT(?:EES)?|PRESENT)\s*[:\-]?\s*/i;
const NOBODY = new Set(['NONE', 'NIL', 'NOBODY']);

/**
 * Parses "ABSENT: 006, 012, 3BR25AI066" against one class roster (decisions C3, C4).
 * Never guesses: any listed token that does not resolve to exactly one roster student is reported, and
 * an empty list is an error unless it explicitly says NONE (so "ABSENT: none" means everyone present).
 */
export function parseAttendance(text: string, roster: RosterStudent[], modeField?: Mode): ParseResult {
  const r: ParseResult = { mode: modeField ?? 'ABSENT', listedIds: [], unmatched: [], duplicates: [], ambiguous: [], invalid: [], errors: [] };
  let body = text.trim();
  const header = HEADER.exec(body);
  if (header) {
    const headerMode: Mode = header[1].toUpperCase().startsWith('ABSENT') ? 'ABSENT' : 'PRESENT';
    if (modeField && modeField !== headerMode) r.errors.push(`The mode is ${modeField} but the text says ${headerMode}.`);
    r.mode = headerMode;
    body = body.slice(header[0].length);
  }

  const tokens = body.split(/[\s,;]+/).map((t) => t.trim().toUpperCase()).filter(Boolean);
  if (tokens.length === 1 && NOBODY.has(tokens[0])) return r;
  if (tokens.length === 0) {
    r.errors.push(`The ${r.mode.toLowerCase()} list is empty. Write NONE if nobody is ${r.mode.toLowerCase()}.`);
    return r;
  }

  const resolve = usnResolver(roster);
  const seen = new Set<string>();
  for (const token of tokens) {
    const found = resolve(token);
    if (found === 'ambiguous') {
      if (!r.ambiguous.includes(token)) r.ambiguous.push(token);
      continue;
    }
    if (found === 'invalid') {
      r.invalid.push(token);
      continue;
    }
    const student = found;
    if (!student) r.unmatched.push(token);
    else if (seen.has(student.id)) r.duplicates.push(token);
    else {
      seen.add(student.id);
      r.listedIds.push(student.id);
    }
  }
  return r;
}

/**
 * Resolves one token against a roster: a 3-character suffix (must be unique in the roster) or a full USN.
 * Shared by attendance lists and marks paste so both follow the same USN rules.
 */
export function usnResolver(roster: RosterStudent[]) {
  const byUsn = new Map(roster.map((s) => [s.usn.toUpperCase(), s]));
  const bySuffix = new Map<string, RosterStudent[]>();
  for (const s of roster) {
    const suffix = s.usn.slice(-3).toUpperCase();
    bySuffix.set(suffix, [...(bySuffix.get(suffix) ?? []), s]);
  }
  return (raw: string): RosterStudent | undefined | 'ambiguous' | 'invalid' => {
    const token = raw.trim().toUpperCase();
    if (token.length === 3) {
      const matches = bySuffix.get(token) ?? [];
      return matches.length > 1 ? 'ambiguous' : matches[0];
    }
    if (token.length > 3 && /^[A-Z0-9]+$/.test(token)) return byUsn.get(token);
    return 'invalid';
  };
}

export const hasIssues = (r: ParseResult) =>
  r.errors.length + r.unmatched.length + r.duplicates.length + r.ambiguous.length + r.invalid.length > 0;

/** The backend, not the client, derives the complement set (API_SPEC §6). */
export function statusesFor(r: ParseResult, roster: RosterStudent[]) {
  const listed = new Set(r.listedIds);
  const other: Mode = r.mode === 'ABSENT' ? 'PRESENT' : 'ABSENT';
  return roster.map((s) => ({ studentId: s.id, status: listed.has(s.id) ? r.mode : other }));
}
