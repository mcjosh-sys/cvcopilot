import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TemplateResume } from "@/features/editor/components/templates/shared";
import { fullResume } from "./fixtures-resume";

const { analyzeResume, MIN_JOB_TERMS } = await import("@/features/ats/engine/analyze");
const { compareJobMatch, jobMatch } = await import("@/features/ats/engine/job-match");
const { JobMatchChangeSummary } = await import("@/features/ats/components/job-match-change");
const { AtsPanel } = await import("@/features/ats/components/ats-panel");

type Report = ReturnType<typeof analyzeResume>;

const now = new Date("2026-12-01T00:00:00Z");

const JOB = [
  "Senior Software Engineer",
  "",
  "Requirements:",
  "- 5+ years of experience with Kubernetes",
  "- Strong React and TypeScript skills",
  "- Kubernetes in production",
  "",
  "Nice to have:",
  "- GraphQL",
  "- AWS",
  "- Strong communication skills",
].join("\n");

const score = (resume: TemplateResume, jobDescription: string | null = JOB) =>
  analyzeResume(resume, { now, jobDescription });

const withSkills = (names: string[]): TemplateResume => ({
  ...fullResume,
  skills: names.map((name) => ({ name })),
});

/** A report with exactly these keywords and coverage, for edge cases. */
function reportWith(keywords: { term: string; matched: boolean; core?: boolean }[], coverage: number): Report {
  return {
    ...score(fullResume),
    job: {
      title: null,
      coverage,
      keywords: keywords.map((k) => ({
        term: k.term,
        kind: "skill" as const,
        importance: k.core ? ("core" as const) : ("bonus" as const),
        matched: k.matched,
      })),
    },
  };
}

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element).replace(/<!-- -->/g, "");

describe("jobMatch", () => {
  test("no job description, no match", () => {
    expect(jobMatch(score(fullResume, null))).toBeNull();
  });

  test("a posting with too few terms gives no percentage", () => {
    const report = score(fullResume, "We are hiring. Must know React.");
    expect(report.job!.keywords.length).toBeLessThan(MIN_JOB_TERMS);
    expect(jobMatch(report)).toBeNull();
  });

  test("the percentage is the ATS check's own weighted coverage", () => {
    const report = score(fullResume);
    const match = jobMatch(report)!;
    expect(match.percent).toBe(Math.round(report.job!.coverage * 100));
    expect(match.total).toBe(report.job!.keywords.length);
    expect(match.matched).toBe(report.job!.keywords.filter((k) => k.matched).length);
    // React, TypeScript and GraphQL are on the resume; Kubernetes and AWS aren't.
    expect(match.percent).toBeGreaterThan(0);
    expect(match.percent).toBeLessThan(100);
  });

  test("missing terms list the required ones first", () => {
    const missing = jobMatch(score(fullResume))!.missing.map((k) => k.term);
    expect(missing[0]).toBe("Kubernetes");
    expect(missing).toContain("AWS");
    expect(missing).not.toContain("React");

    const report = reportWith(
      [
        { term: "Bonus", matched: false },
        { term: "Found", matched: true },
        { term: "Core", matched: false, core: true },
      ],
      0.25,
    );
    expect(jobMatch(report)!.missing.map((k) => k.term)).toEqual(["Core", "Bonus"]);
  });

  test("it never rounds up to 100% while a term is missing", () => {
    const keywords = [
      ...Array.from({ length: 29 }, (_, i) => ({ term: `Skill ${i}`, matched: true, core: true })),
      { term: "Rare", matched: false },
    ];
    expect(jobMatch(reportWith(keywords, 0.996))!.percent).toBe(99);
    expect(jobMatch(reportWith(keywords.map((k) => ({ ...k, matched: true })), 1))!.percent).toBe(100);
  });
});

describe("compareJobMatch", () => {
  test("lists the terms a rewrite adds and the ones it takes out", () => {
    const before = score(fullResume);
    const after = score(withSkills(["React", "TypeScript", "Kubernetes", "AWS"]));
    const change = compareJobMatch(before, after)!;
    expect(change.before).toEqual(jobMatch(before)!);
    expect(change.after).toEqual(jobMatch(after)!);
    expect(change.gained.sort()).toEqual(["AWS", "Kubernetes"]);
    expect(change.lost).toEqual(["GraphQL"]);
    expect(change.after.percent).toBeGreaterThan(change.before.percent);
  });

  test("an unchanged resume gains and loses nothing", () => {
    const change = compareJobMatch(score(fullResume), score(fullResume))!;
    expect(change.gained).toEqual([]);
    expect(change.lost).toEqual([]);
    expect(change.after.percent).toBe(change.before.percent);
  });

  test("nothing to compare without a measurable posting", () => {
    expect(compareJobMatch(score(fullResume, null), score(fullResume, null))).toBeNull();
  });
});

describe("JobMatchChangeSummary", () => {
  test("shows the change, what was added and dropped, and what's still missing", () => {
    const change = compareJobMatch(score(fullResume), score(withSkills(["React", "TypeScript", "Kubernetes"])))!;
    const html = render(createElement(JobMatchChangeSummary, { change }));
    expect(html).toContain(`From ${change.before.percent}% to ${change.after.percent}%`);
    expect(html).toContain("New to your resume: </dt><dd class=\"inline\">Kubernetes. It wasn&#x27;t anywhere in it before; keep it only if it&#x27;s true for you.</dd>");
    expect(html).toContain("No longer uses: </dt><dd class=\"inline\">GraphQL</dd>");
    expect(html).toMatch(/Still missing: <\/dt><dd class="inline">[^<]*AWS[^<]*\. Add only the ones you can back up\./);
    expect(html).toContain("doesn&#x27;t predict whether you&#x27;ll get the job");
    expect(html).not.toContain("uses the same terms");
  });

  test("says so when the terms didn't change", () => {
    const change = compareJobMatch(score(fullResume), score(fullResume))!;
    const html = render(createElement(JobMatchChangeSummary, { change }));
    expect(html).toContain("The tailored version uses the same terms from the posting.");
    expect(html).not.toContain("New to your resume");
    expect(html).not.toContain("No longer uses");
  });

  test("long lists are cut short", () => {
    const terms = Array.from({ length: 9 }, (_, i) => `T${i}`);
    const before = reportWith(terms.map((term) => ({ term, matched: false })), 0);
    const after = reportWith(terms.map((term) => ({ term, matched: true })), 1);
    const html = render(createElement(JobMatchChangeSummary, { change: compareJobMatch(before, after)! }));
    expect(html).toContain("T0, T1, T2, T3, T4, T5, and 3 more");
    expect(html).not.toContain("T6");
  });
});

describe("ATS panel", () => {
  const panel = (report: Report) =>
    render(
      createElement(AtsPanel, {
        report,
        jobDescription: null,
        stepLabel: (id) => id,
        onGoToStep: () => {},
        onAddSkill: () => {},
        aiReview: { onRun: () => {}, busy: false },
      }),
    );

  test("shows the job match percentage with the keyword chips", () => {
    const report = score(fullResume);
    const match = jobMatch(report)!;
    const html = panel(report);
    expect(html).toContain("<h3>Job match</h3>");
    expect(html).toContain(`${match.matched} of ${match.total} terms found`);
    expect(html).toContain(`>${match.percent}%</span>`);
    expect(html).toContain(`role="meter" aria-label="Keyword match" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${match.percent}"`);
    expect(html).toContain("not your chances of getting the job");
    expect(html).toContain("Add Kubernetes to your skills");
  });

  test("no job match card without a measurable posting", () => {
    expect(panel(score(fullResume, null))).not.toContain("<h3>Job match</h3>");
    expect(panel(score(fullResume, "We are hiring. Must know React."))).not.toContain("<h3>Job match</h3>");
  });
});
