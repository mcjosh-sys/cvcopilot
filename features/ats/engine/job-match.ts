import { type AtsKeywordResult, type AtsReport, MIN_JOB_TERMS } from "./analyze";

export type JobMatch = {
  /**
   * The ATS report's weighted keyword coverage as a percentage, 0 to 100.
   * Core terms count double and soft skills half, so it can differ from
   * matched / total.
   */
  percent: number;
  matched: number;
  total: number;
  /** Terms the resume doesn't use yet, core ones first. */
  missing: AtsKeywordResult[];
};

export type JobMatchChange = {
  before: JobMatch;
  after: JobMatch;
  /** Terms the new version uses that the old one didn't. */
  gained: string[];
  /** Terms the old version used that the new one doesn't. */
  lost: string[];
};

/**
 * How well the resume covers the posting's keywords, or null without a job
 * description that names enough terms to measure. It counts words, so it says
 * nothing about whether the person fits the job.
 */
export function jobMatch(report: AtsReport): JobMatch | null {
  const job = report.job;
  if (!job || job.keywords.length < MIN_JOB_TERMS) return null;
  const missing = job.keywords
    .filter((k) => !k.matched)
    .sort((a, b) => (a.importance === "core" ? 0 : 1) - (b.importance === "core" ? 0 : 1));
  const total = job.keywords.length;
  // Rounding never claims a full match while a term is missing.
  const percent = missing.length === 0 ? 100 : Math.min(99, Math.round(job.coverage * 100));
  return { percent, matched: total - missing.length, total, missing };
}

/**
 * The match before and after an AI edit. Both reports must come from the same
 * job description, so the posting's terms are the same on each side and a term
 * listed as lost was really taken out of the resume.
 */
export function compareJobMatch(before: AtsReport, after: AtsReport): JobMatchChange | null {
  const from = jobMatch(before);
  const to = jobMatch(after);
  if (!from || !to) return null;
  const usedBefore = new Set(before.job!.keywords.filter((k) => k.matched).map((k) => k.term));
  const usedAfter = new Set(after.job!.keywords.filter((k) => k.matched).map((k) => k.term));
  return {
    before: from,
    after: to,
    gained: [...usedAfter].filter((t) => !usedBefore.has(t)),
    lost: [...usedBefore].filter((t) => !usedAfter.has(t)),
  };
}
