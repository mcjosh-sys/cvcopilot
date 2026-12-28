import { analyzeResume } from "@/features/ats/engine/analyze";
import { jobMatch } from "@/features/ats/engine/job-match";
import type { TemplateResume } from "@/features/editor/components/templates/shared";

/** How well a resume covers a job's keywords, as the board card shows it. */
export type ApplicationMatch = { percent: number; matched: number; total: number };

/**
 * The same keyword match the editor's ATS panel shows for this resume and job
 * description. Null when the description has too few terms to score, or the
 * resume can't be read.
 */
export function applicationMatch(
  resume: TemplateResume,
  jobDescription: string,
): ApplicationMatch | null {
  if (!jobDescription.trim()) return null;
  try {
    const match = jobMatch(analyzeResume(resume, { jobDescription }));
    return match && { percent: match.percent, matched: match.matched, total: match.total };
  } catch (error) {
    console.error("[applications] Could not score an application", error);
    return null;
  }
}
