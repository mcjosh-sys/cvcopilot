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

/** Largest CV file accepted for import. */
export const MAX_CV_FILE_BYTES = 5 * 1024 * 1024;

/** Longest CV text sent to the AI. A two-page CV is about 5,000 characters. */
export const MAX_CV_TEXT_LENGTH = 30_000;

/** Less text than this almost always means a scan or a photo, not a real text file. */
export const MIN_CV_TEXT_LENGTH = 100;

/** Why this CV text can't go to the AI, or null when it can. */
export function cvTextProblem(value: string): string | null {
  if (value.trim().length < MIN_CV_TEXT_LENGTH) {
    return "We couldn't find enough text in this file. If it's a scan or a photo, export your CV again as a PDF with selectable text, or as a Word document.";
  }
  if (value.length > MAX_CV_TEXT_LENGTH) {
    return `This file has too much text to import (${count(value.length)} characters). A CV is usually under 10,000; keep it under ${count(MAX_CV_TEXT_LENGTH)}.`;
  }
  return null;
}

/** Server: stops CV text that can't go to the AI, before any limit is counted. */
export function checkCvText(value: unknown): string {
  if (typeof value !== "string") throw new AppError("Invalid CV text", { status: 400 });
  const problem = cvTextProblem(value);
  if (problem) throw new InputError(problem);
  return value;
}
