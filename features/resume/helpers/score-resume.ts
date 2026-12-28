import { analyzeResume } from "@/features/ats/engine/analyze";
import { parseResumeToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import type { RawResume } from "@/features/resume/actions/resume.actions";

/**
 * The ATS readiness score saved with the resume, computed from the same data
 * the templates render. The editor shows the same number live.
 */
export function scoreResume(data: Partial<RawResume>): number {
  try {
    return analyzeResume(parseResumeToTemplateResume(data as RawResume), {
      templateId: data.template,
      jobDescription: data.jobDescription,
    }).score;
  } catch (error) {
    console.error("[ats] Could not score resume", error);
    return 0;
  }
}
