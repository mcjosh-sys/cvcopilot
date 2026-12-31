/**
 * The fields of a job application on the board, and the checks on them.
 * Shared by the add/edit form, which checks as you type, and the actions,
 * which enforce them.
 */
import { z } from "zod";
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/features/ai/input-limits";
import { InputError } from "@/lib/errors";
import { ApplicationStatus } from "@/lib/generated/prisma";

export { ApplicationStatus };

/** In board order. */
export const APPLICATION_STATUSES = [
  ApplicationStatus.SAVED,
  ApplicationStatus.APPLIED,
  ApplicationStatus.INTERVIEW,
  ApplicationStatus.OFFER,
  ApplicationStatus.REJECTED,
  ApplicationStatus.WITHDRAWN,
] as const;

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  SAVED: "Saved",
  APPLIED: "Applied",
  INTERVIEW: "Interview",
  OFFER: "Offer",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
};

/** Still in progress. The board scores these against their resume. */
export const OPEN_STATUSES: readonly ApplicationStatus[] = [
  ApplicationStatus.SAVED,
  ApplicationStatus.APPLIED,
  ApplicationStatus.INTERVIEW,
  ApplicationStatus.OFFER,
];

/** Statuses that mean the user has applied. The first move to one sets `appliedAt`. */
const APPLIED_STATUSES: readonly ApplicationStatus[] = [
  ApplicationStatus.APPLIED,
  ApplicationStatus.INTERVIEW,
  ApplicationStatus.OFFER,
];

export const MAX_COMPANY_LENGTH = 120;
export const MAX_ROLE_LENGTH = 120;
export const MAX_URL_LENGTH = 2_000;
export const MAX_NOTES_LENGTH = 5_000;

/** The board shows this many applications, newest first. */
export const BOARD_LIMIT = 200;

const count = (n: number) => n.toLocaleString("en");

/** "example.com/jobs/1" means https://example.com/jobs/1. */
function withScheme(value: string): string {
  return /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
}

const jobLink = z
  .string()
  .trim()
  .max(MAX_URL_LENGTH, "This link is too long.")
  .transform((value) => (value ? withScheme(value) : ""))
  .pipe(
    z.union([
      z.literal(""),
      z.url({
        protocol: /^https?$/,
        hostname: z.regexes.domain,
        message: "Enter the job link as a web address, like https://example.com/jobs/123.",
      }),
    ]),
  );

/** A calendar date as a date input gives it, "YYYY-MM-DD". */
const calendarDate = z
  .string()
  .trim()
  .refine((value) => !value || isCalendarDate(value), "Enter the deadline as a date.");

export function isCalendarDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  // new Date rolls 2026-02-30 over to March, so compare the parts back.
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === Number(match[1]) &&
    date.getUTCMonth() + 1 === Number(match[2]) &&
    date.getUTCDate() === Number(match[3]) &&
    date.getUTCFullYear() >= 2000 &&
    date.getUTCFullYear() <= 2100
  );
}

/** A job without a resume, refused in the form and on the server. */
export const NEEDS_RESUME = "Choose the resume for this job.";

export const applicationSchema = z.object({
  company: z
    .string()
    .trim()
    .min(1, "Add the company name.")
    .max(MAX_COMPANY_LENGTH, `Keep the company name under ${MAX_COMPANY_LENGTH} characters.`),
  role: z
    .string()
    .trim()
    .min(1, "Add the job title.")
    .max(MAX_ROLE_LENGTH, `Keep the job title under ${MAX_ROLE_LENGTH} characters.`),
  url: jobLink.optional(),
  jobDescription: z
    .string()
    .max(
      MAX_JOB_DESCRIPTION_LENGTH,
      `This job description is too long. Keep it under ${count(MAX_JOB_DESCRIPTION_LENGTH)} characters: the role, requirements and responsibilities are enough.`,
    )
    .optional(),
  status: z.enum(ApplicationStatus, "Choose a status.").optional(),
  deadline: calendarDate.nullable().optional(),
  notes: z
    .string()
    .max(MAX_NOTES_LENGTH, `Keep notes under ${count(MAX_NOTES_LENGTH)} characters.`)
    .optional(),
  /** A job always has a resume: the app asks for one, and so does the server. */
  resumeId: z.string(NEEDS_RESUME).min(1, NEEDS_RESUME).max(64),
});

/** What the add/edit form sends. */
export type ApplicationInput = z.input<typeof applicationSchema>;

/** An application's fields as they're stored. */
export type ApplicationData = {
  company: string;
  role: string;
  url: string | null;
  jobDescription: string;
  status: ApplicationStatus;
  deadline: Date | null;
  notes: string;
  resumeId: string;
};

/** Server: the stored form of what the user entered, or an InputError saying what to fix. */
export function parseApplicationInput(input: unknown): ApplicationData {
  const parsed = applicationSchema.safeParse(input);
  if (!parsed.success) throw new InputError(parsed.error.issues[0].message);
  const { company, role, url, jobDescription, status, deadline, notes, resumeId } = parsed.data;
  return {
    company,
    role,
    url: url || null,
    jobDescription: jobDescription?.trim() ? jobDescription : "",
    status: status ?? ApplicationStatus.SAVED,
    deadline: deadline ? new Date(`${deadline}T00:00:00.000Z`) : null,
    notes: notes ?? "",
    resumeId,
  };
}

/** A stored deadline as the date input shows it. */
export function deadlineString(deadline: Date | null): string | null {
  return deadline ? deadline.toISOString().slice(0, 10) : null;
}

/**
 * When the user applied: kept once set, otherwise set the first time the
 * status moves to APPLIED or past it. Moving back to SAVED keeps the date.
 */
export function appliedAtFor(
  status: ApplicationStatus,
  appliedAt: Date | null,
  now = new Date(),
): Date | null {
  if (appliedAt) return appliedAt;
  return APPLIED_STATUSES.includes(status) ? now : null;
}

/** Resume titles are capped at this length, as createResume and renameResume cap them. */
const MAX_RESUME_TITLE_LENGTH = 120;

/** The title of a resume made for a job: "Role at Company". */
export function resumeTitleFor({ role, company }: { role: string; company: string }): string {
  const title = `${role.trim()} at ${company.trim()}`;
  if (title.length <= MAX_RESUME_TITLE_LENGTH) return title;
  return `${title.slice(0, MAX_RESUME_TITLE_LENGTH - 1).trimEnd()}…`;
}
