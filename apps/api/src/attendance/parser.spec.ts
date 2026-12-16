import { hasIssues, parseAttendance, statusesFor, type RosterStudent } from './parser.js';

const roster: RosterStudent[] = [
  { id: 's006', usn: '3BR25AI006', name: 'Six' },
  { id: 's012', usn: '3BR25AI012', name: 'Twelve' },
  { id: 's066', usn: '3BR25AI066', name: 'Sixty-six' },
  { id: 'x066', usn: '3BR24AI066', name: 'Lateral sixty-six' }, // same suffix as s066
  { id: 's100', usn: '3BR25AI100', name: 'Hundred' },
];
const statusOf = (text: string, mode?: 'ABSENT' | 'PRESENT') => {
  const r = parseAttendance(text, roster, mode);
  return Object.fromEntries(statusesFor(r, roster).map((s) => [s.studentId, s.status]));
};

describe('parseAttendance', () => {
  it('matches 006 to the full USN ending in 006, keeping the leading zero', () => {
    const r = parseAttendance('ABSENT: 006', roster);
    expect(r.listedIds).toEqual(['s006']);
    expect(hasIssues(r)).toBe(false);
  });

  it('does not treat 6 as 006', () => {
    const r = parseAttendance('ABSENT: 6', roster);
    expect(r.invalid).toEqual(['6']);
    expect(r.listedIds).toEqual([]);
  });

  it('ABSENT mode marks the listed absent and only the roster complement present', () => {
    expect(statusOf('ABSENT: 006, 012')).toEqual({ s006: 'ABSENT', s012: 'ABSENT', s066: 'PRESENT', x066: 'PRESENT', s100: 'PRESENT' });
  });

  it('PRESENT mode marks the listed present and only the roster complement absent', () => {
    expect(statusOf('PRESENT: 006, 100')).toEqual({ s006: 'PRESENT', s012: 'ABSENT', s066: 'ABSENT', x066: 'ABSENT', s100: 'PRESENT' });
  });

  it('flags unknown suffixes, including USNs from another section', () => {
    const r = parseAttendance('ABSENT: 999, 3BR25AI050', roster);
    expect(r.unmatched).toEqual(['999', '3BR25AI050']);
  });

  it('flags duplicates, also when a suffix and the full USN name the same student', () => {
    const r = parseAttendance('ABSENT: 006 006, 3br25ai006', roster);
    expect(r.listedIds).toEqual(['s006']);
    expect(r.duplicates).toEqual(['006', '3BR25AI006']);
  });

  it('requires the full USN for an ambiguous suffix and accepts it in the same list', () => {
    expect(parseAttendance('ABSENT: 066', roster).ambiguous).toEqual(['066']);
    const r = parseAttendance('ABSENT: 3BR24AI066, 012', roster);
    expect(r.listedIds).toEqual(['x066', 's012']);
    expect(hasIssues(r)).toBe(false);
  });

  it('rejects empty input instead of marking everyone present or absent', () => {
    expect(parseAttendance('ABSENT:', roster).errors).toHaveLength(1);
    expect(parseAttendance('   ', roster).errors).toHaveLength(1);
  });

  it('accepts an explicit NONE', () => {
    const r = parseAttendance('ABSENT: none', roster);
    expect(hasIssues(r)).toBe(false);
    expect(statusesFor(r, roster).every((s) => s.status === 'PRESENT')).toBe(true);
  });

  it('rejects a mode field that contradicts the text header, and uses the header when no field is sent', () => {
    expect(parseAttendance('PRESENT: 006', roster, 'ABSENT').errors).toHaveLength(1);
    expect(parseAttendance('present - 006', roster).mode).toBe('PRESENT');
    expect(parseAttendance('006 012', roster).mode).toBe('ABSENT'); // ABSENT is the default (PRD §9.3)
  });
});
