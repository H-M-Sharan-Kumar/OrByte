import { describe, expect, it } from "vitest";
import { resolveAttendance, resolveMarks } from "@/server/identity";

const roster = [
  { id: "a", usn: "3BR25AI006", name: "A" },
  { id: "b", usn: "3BR25AI007", name: "B" },
  { id: "c", usn: "3BR25CS106", name: "C" },
  { id: "d", usn: "3BR25ME106", name: "D" },
];

describe("resolveAttendance", () => {
  it("matches suffixes with leading zeros and full USNs, case-insensitively", () => {
    const r = resolveAttendance(roster, { present: ["006", "3br25ai007"], absent: [] });
    expect([...r.marks]).toEqual([["a", "present"], ["b", "present"]]);
    expect(r.issues).toEqual([]);
  });
  it("never guesses: ambiguous, unmatched and malformed tokens are flagged", () => {
    const r = resolveAttendance(roster, { present: ["106", "999", "6"], absent: [] });
    expect(r.marks.size).toBe(0);
    expect(r.issues.map((i) => i.type)).toEqual(["ambiguous", "unmatched", "unmatched"]);
    expect(r.issues.every((i) => i.blocking)).toBe(true);
  });
  it("flags students listed as both present and absent and leaves them unmarked", () => {
    const r = resolveAttendance(roster, { present: ["006"], absent: ["006"] });
    expect(r.marks.has("a")).toBe(false);
    expect(r.issues[0]).toMatchObject({ type: "conflict", blocking: true });
  });
  it("counts duplicates once with a warning", () => {
    const r = resolveAttendance(roster, { present: ["006", "006"], absent: [] });
    expect(r.marks.get("a")).toBe("present");
    expect(r.issues[0]).toMatchObject({ type: "duplicate", blocking: false });
  });
});

describe("resolveMarks", () => {
  it("accepts valid scores and rejects bad ones with reasons", () => {
    const r = resolveMarks(roster, [
      { token: "006", score: "18" }, { token: "007", score: "21" }, { token: "3BR25CS106", score: "-1" },
      { token: "3BR25ME106", score: "abc" }, { token: "999", score: "5" },
    ], 20);
    expect([...r.accepted]).toEqual([["a", 18]]);
    expect(r.rejected.map((x) => x.token)).toEqual(["007", "3BR25CS106", "3BR25ME106", "999"]);
  });
  it("rejects both rows when a student is entered twice", () => {
    const r = resolveMarks(roster, [{ token: "006", score: "10" }, { token: "006", score: "12" }], 20);
    expect(r.accepted.size).toBe(0);
    expect(r.rejected).toHaveLength(2);
  });
  it("allows decimals up to two places and zero", () => {
    const r = resolveMarks(roster, [{ token: "006", score: "0" }, { token: "007", score: "12.5" }, { token: "3BR25CS106", score: "1.255" }], 20);
    expect([...r.accepted.values()]).toEqual([0, 12.5]);
    expect(r.rejected).toHaveLength(1);
  });
});
