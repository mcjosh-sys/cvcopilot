import type { AIResume } from "@/features/ai/prompts";
import { parseResume, stepsToAIResume } from "@/features/editor/helpers/resume-helpers";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import { runWithDom } from "@/lib/dom";

/**
 * A stored resume as the AI reads it, for AI calls made on the server: the
 * sections shown on the page, without the header (the page prints the name
 * and contact).
 *
 * Entry descriptions are stored as the editor's Lexical JSON, and turning
 * them into HTML needs a DOM, which a server action doesn't have. In the
 * browser `stepsToAIResume` has one; here it runs inside `runWithDom`.
 */
export function shownAIResume(stored: RawResume): AIResume {
  const { steps } = parseResume(stored);
  return runWithDom(() => stepsToAIResume(steps.filter((s) => s.enabled && s.id !== "header")));
}
