/**
 * Limits on what the user's text may send to the AI. Shared by the copilot
 * panel, which warns as you type, and the actions, which enforce them.
 */
import { AppError, InputError } from "@/lib/errors";

/** Longest job description sent to the AI, in characters. Real postings run about 2,000 to 10,000. */
export const MAX_JOB_DESCRIPTION_LENGTH = 20_000;

/** Longest description sent to the AI to split into bullets. */
export const MAX_BULLETS_SOURCE_LENGTH = 50_000;

const count = (n: number) => n.toLocaleString("en");

/** Why this job description can't go to the AI, or null when it can. */
export function jobDescriptionProblem(value: string): string | null {
  if (!value.trim()) return "Paste a job description first.";
  if (value.length > MAX_JOB_DESCRIPTION_LENGTH) {
    return `This job description is too long (${count(value.length)} characters). Keep it under ${count(MAX_JOB_DESCRIPTION_LENGTH)}: the role, requirements and responsibilities are enough.`;
  }
  return null;
}

/** Server: stops a job description that can't go to the AI, before any limit is counted. */
export function checkJobDescription(value: unknown): string {
  if (typeof value !== "string") throw new AppError("Invalid job description", { status: 400 });
  const problem = jobDescriptionProblem(value);
  if (problem) throw new InputError(problem);
  return value;
}
