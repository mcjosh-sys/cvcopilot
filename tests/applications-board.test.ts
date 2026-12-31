import { describe, expect, test } from "bun:test";
import type { ApplicationCard, ApplicationDetails } from "@/features/applications/actions/applications.actions";
import { compareCards, groupByStatus, toCard } from "@/features/applications/board";
import { daysUntil, deadlineLabel, formatDay, localDay } from "@/features/applications/deadline";

describe("deadlines", () => {
  const today = "2026-12-28";

  test("days count by calendar date, across months and years", () => {
    expect(daysUntil("2026-12-28", today)).toBe(0);
    expect(daysUntil("2026-12-31", today)).toBe(3);
    expect(daysUntil("2027-01-04", today)).toBe(7);
    expect(daysUntil("2026-12-27", today)).toBe(-1);
    // Clocks change in March; whole days still come out whole.
    expect(daysUntil("2027-04-01", "2027-03-01")).toBe(31);
  });

  test("labels read from the viewer's date", () => {
    const label = (deadline: string) => deadlineLabel(deadline, today);
    expect(label("2026-12-20")).toEqual({ text: "Was due 20 Dec", tone: "passed" });
    expect(label("2026-12-27")).toEqual({ text: "Was due yesterday", tone: "passed" });
    expect(label("2026-12-28")).toEqual({ text: "Due today", tone: "today" });
    expect(label("2026-12-29")).toEqual({ text: "Due tomorrow", tone: "soon" });
    expect(label("2026-12-31")).toEqual({ text: "Due in 3 days", tone: "soon" });
    expect(label("2027-01-02")).toEqual({ text: "Due in 5 days", tone: "later" });
    expect(label("2027-01-04")).toEqual({ text: "Due 4 Jan 2027", tone: "later" });
    expect(deadlineLabel("2027-02-14", "2027-01-01")).toEqual({ text: "Due 14 Feb", tone: "later" });
  });

  test("the year shows only when it isn't this year", () => {
    expect(formatDay("2026-03-09", today)).toBe("9 Mar");
    expect(formatDay("2025-03-09", today)).toBe("9 Mar 2025");
  });

  test("the viewer's date is their local calendar date", () => {
    expect(localDay(new Date(2027, 0, 5, 23, 30))).toBe("2027-01-05");
    expect(localDay(new Date(2027, 0, 5, 0, 5))).toBe("2027-01-05");
  });
});

const card = (id: string, extra: Partial<ApplicationCard> = {}): ApplicationCard => ({
  id,
  company: "Paylane",
  role: "Engineer",
  url: null,
  status: "SAVED",
  deadline: null,
  appliedAt: null,
  notes: "",
  resume: { id: "resume_1", title: "Frontend CV" },
  createdAt: new Date("2026-12-01T10:00:00Z"),
  updatedAt: new Date("2026-12-01T10:00:00Z"),
  hasJobDescription: true,
  match: { percent: 64, matched: 7, total: 11 },
  hasLetter: false,
  ...extra,
});

/** The fields a card adds, removed again. */
function withoutCardFields(c: ApplicationCard): Omit<ApplicationDetails, "jobDescription"> {
  const rest: Partial<ApplicationCard> = { ...c };
  delete rest.hasJobDescription;
  delete rest.match;
  delete rest.hasLetter;
  return rest as Omit<ApplicationDetails, "jobDescription">;
}

describe("board", () => {
  test("in a column, the soonest deadline comes first, then the latest change", () => {
    const cards = [
      card("no_deadline_old", { updatedAt: new Date("2026-12-01") }),
      card("later", { deadline: "2027-02-01" }),
      card("no_deadline_new", { updatedAt: new Date("2026-12-20") }),
      card("sooner", { deadline: "2027-01-05" }),
    ];
    expect([...cards].sort(compareCards).map((c) => c.id)).toEqual([
      "sooner",
      "later",
      "no_deadline_new",
      "no_deadline_old",
    ]);
  });

  test("cards group by status, every status present", () => {
    const groups = groupByStatus([
      card("a", { status: "APPLIED" }),
      card("b", { status: "REJECTED" }),
      card("c", { status: "APPLIED", deadline: "2027-01-01" }),
    ]);
    expect(Object.keys(groups)).toEqual(["SAVED", "APPLIED", "INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"]);
    expect(groups.APPLIED.map((c) => c.id)).toEqual(["c", "a"]);
    expect(groups.REJECTED.map((c) => c.id)).toEqual(["b"]);
    expect(groups.SAVED).toEqual([]);
  });

  describe("toCard keeps the match only while it still applies", () => {
    const previous = card("a");
    const details = (extra: Partial<ApplicationDetails> = {}): ApplicationDetails => ({
      ...withoutCardFields(previous),
      jobDescription: "React, TypeScript and GraphQL",
      ...extra,
    });

    test("same resume and still open: kept", () => {
      expect(toCard(details({ status: "INTERVIEW" }), previous).match).toEqual(previous.match);
    });

    test("another resume, closed, no description, or nothing to keep: dropped", () => {
      expect(toCard(details({ resume: { id: "resume_2", title: "Backend CV" } }), previous).match).toBeNull();
      expect(toCard(details({ status: "REJECTED" }), previous).match).toBeNull();
      const noDescription = toCard(details({ jobDescription: "  " }), previous);
      expect(noDescription.hasJobDescription).toBe(false);
      expect(noDescription.match).toBeNull();
      expect(toCard(details(), undefined).match).toBeNull();
    });

    test("the card carries no job description", () => {
      expect(toCard(details(), previous)).not.toHaveProperty("jobDescription");
    });

    test("an edit keeps whether the job has a letter; a new job has none", () => {
      expect(toCard(details(), card("a", { hasLetter: true })).hasLetter).toBe(true);
      expect(toCard(details(), previous).hasLetter).toBe(false);
      expect(toCard(details(), undefined).hasLetter).toBe(false);
    });
  });
});
