"use server";

import type { TemplateResume } from "@/features/editor/components/templates/shared";
import { parseResumeToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import { COPY_SOURCE, writeResumeCopy } from "@/features/resume/helpers/copy-resume";
import { RESUME_LISTS } from "@/features/resume/helpers/resume-lists";
import { returnLimits } from "@/lib/action-result";
import { prisma } from "@/lib/db";
import { AppError, InputError } from "@/lib/errors";
import type { ApplicationStatus, JobApplication } from "@/lib/generated/prisma";
import { enforceRateLimit } from "@/lib/rate-limit";
import { checkResumeLimit } from "@/lib/subscription";
import { getUserId } from "@/server/action";
import {
  APPLICATION_STATUSES,
  BOARD_LIMIT,
  OPEN_STATUSES,
  appliedAtFor,
  deadlineString,
  parseApplicationInput,
  resumeTitleFor,
  type ApplicationData,
  type ApplicationInput,
} from "../application-fields";
import { applicationMatch, type ApplicationMatch } from "../application-match";

/** An application with everything the add/edit form shows. */
export type ApplicationDetails = {
  id: string;
  company: string;
  role: string;
  url: string | null;
  jobDescription: string;
  status: ApplicationStatus;
  /** "YYYY-MM-DD" */
  deadline: string | null;
  appliedAt: Date | null;
  notes: string;
  /** The linked resume, unless it was deleted. */
  resume: { id: string; title: string } | null;
  createdAt: Date;
  updatedAt: Date;
};

/** An application as the board shows it: no job description, but its match. */
export type ApplicationCard = Omit<ApplicationDetails, "jobDescription"> & {
  hasJobDescription: boolean;
  /** How well the linked resume matches the job. Only open applications are scored. */
  match: ApplicationMatch | null;
  /** Whether a cover letter has been written for it: a saved letter with words in it. */
  hasLetter: boolean;
};

/** The job a resume was made for, as the editor header names it. */
export type ResumeJob = { id: string; role: string; company: string };

export type UpcomingDeadline = {
  id: string;
  company: string;
  role: string;
  status: ApplicationStatus;
  /** "YYYY-MM-DD" */
  deadline: string;
};

const WITH_RESUME = {
  resume: { select: { id: true, title: true, isDeleted: true } },
} as const;

type Row = JobApplication & {
  resume: { id: string; title: string | null; isDeleted: boolean } | null;
};

function checkId(id: unknown): string {
  if (typeof id !== "string" || !id) throw new AppError("Invalid application", { status: 400 });
  return id;
}

/** A soft-deleted resume counts as none. */
function linkedResume(row: Row): ApplicationDetails["resume"] {
  if (!row.resume || row.resume.isDeleted) return null;
  return { id: row.resume.id, title: row.resume.title || "Untitled resume" };
}

function toDetails(row: Row): ApplicationDetails {
  return {
    id: row.id,
    company: row.company,
    role: row.role,
    url: row.url,
    jobDescription: row.jobDescription,
    status: row.status,
    deadline: deadlineString(row.deadline),
    appliedAt: row.appliedAt,
    notes: row.notes,
    resume: linkedResume(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** The columns the form sets. */
function formFields(data: ApplicationData) {
  const { company, role, url, jobDescription, status, deadline, notes } = data;
  return { company, role, url, jobDescription, status, deadline, notes };
}

/** An application the user owns, or a 404. */
async function findOwned(userId: string, id: string) {
  const row = await prisma.jobApplication.findFirst({
    where: { id, userId },
    select: { id: true, resumeId: true, appliedAt: true },
  });
  if (!row) throw new AppError("Application not found", { status: 404 });
  return row;
}

/**
 * The resume to link, after checking the user owns it and it isn't deleted.
 * The foreign key can't check the owner.
 */
async function ownedResumeId(userId: string, resumeId: string): Promise<string> {
  const resume = await prisma.resume.findFirst({
    where: { id: resumeId, userId, isDeleted: false },
    select: { id: true },
  });
  if (!resume) throw new InputError("That resume isn't available any more. Choose another one.");
  return resume.id;
}

/** The user's resumes with these ids, ready to score. Each is read once, however many jobs use it. */
async function loadResumes(userId: string, ids: string[]): Promise<Map<string, TemplateResume>> {
  const unique = [...new Set(ids)];
  const loaded = new Map<string, TemplateResume>();
  if (unique.length === 0) return loaded;
  const resumes = await prisma.resume.findMany({
    where: { id: { in: unique }, userId, isDeleted: false },
    include: RESUME_LISTS,
  });
  for (const resume of resumes) {
    try {
      loaded.set(resume.id, parseResumeToTemplateResume(resume as unknown as RawResume));
    } catch (error) {
      console.error("[applications] Could not read a resume to score", error);
    }
  }
  return loaded;
}

/**
 * The board: the newest applications first, up to BOARD_LIMIT. Open ones
 * with a job description and a linked resume get their keyword match,
 * worked out now, so it follows every edit to the resume.
 */
export async function getApplications(): Promise<ApplicationCard[]> {
  const userId = await getUserId();
  const rows: Row[] = await prisma.jobApplication.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: BOARD_LIMIT,
    include: WITH_RESUME,
  });
  const toScore = new Set(
    rows.filter(
      (row) => OPEN_STATUSES.includes(row.status) && linkedResume(row) && row.jobDescription.trim(),
    ),
  );
  const [resumes, letters] = await Promise.all([
    loadResumes(
      userId,
      [...toScore].map((row) => row.resumeId as string),
    ),
    // Saved bodies are tidied, so a cleared letter is stored as "".
    prisma.coverLetter.findMany({
      where: { userId, jobApplicationId: { in: rows.map((row) => row.id) }, body: { not: "" } },
      select: { jobApplicationId: true },
    }),
  ]);
  const written = new Set(letters.map((letter) => letter.jobApplicationId));
  return rows.map((row) => {
    const { jobDescription, ...details } = toDetails(row);
    const resume = toScore.has(row) ? resumes.get(row.resumeId as string) : undefined;
    return {
      ...details,
      hasJobDescription: jobDescription.trim() !== "",
      match: resume ? applicationMatch(resume, jobDescription) : null,
      hasLetter: written.has(row.id),
    };
  });
}

/** One application for the edit form, or null when the user has none with this id. */
export async function getApplication(id: string): Promise<ApplicationDetails | null> {
  const userId = await getUserId();
  const row = await prisma.jobApplication.findFirst({
    where: { id: checkId(id), userId },
    include: WITH_RESUME,
  });
  return row && toDetails(row);
}

/**
 * The next deadlines of open applications, soonest first. Counted from the
 * start of yesterday in UTC, so a deadline that is still today somewhere
 * isn't dropped; the page labels each one against the viewer's own date.
 */
export async function getNextDeadlines(limit = 3): Promise<UpcomingDeadline[]> {
  const userId = await getUserId();
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - 1);
  const rows = await prisma.jobApplication.findMany({
    where: { userId, status: { in: [...OPEN_STATUSES] }, deadline: { gte: since } },
    orderBy: { deadline: "asc" },
    take: Math.min(Math.max(Math.trunc(Number(limit)) || 3, 1), 10),
    select: { id: true, company: true, role: true, status: true, deadline: true },
  });
  return rows.map((row) => ({ ...row, deadline: deadlineString(row.deadline) as string }));
}

/** Adds an application to the board. */
export async function createApplication(input: ApplicationInput) {
  return returnLimits(async (): Promise<ApplicationDetails> => {
    const userId = await getUserId();
    const data = parseApplicationInput(input);
    await enforceRateLimit("applications", userId);
    const resumeId = data.resumeId ? await ownedResumeId(userId, data.resumeId) : null;
    const row = await prisma.jobApplication.create({
      data: {
        ...formFields(data),
        userId,
        resumeId,
        appliedAt: appliedAtFor(data.status, null),
      },
      include: WITH_RESUME,
    });
    return toDetails(row);
  });
}

/** Saves the add/edit form over an application. */
export async function updateApplication(id: string, input: ApplicationInput) {
  return returnLimits(async (): Promise<ApplicationDetails> => {
    const userId = await getUserId();
    const data = parseApplicationInput(input);
    const current = await findOwned(userId, checkId(id));
    // Sending back the resume that's already linked changes nothing, even if
    // it was deleted since.
    let resumeId: string | null | undefined = undefined;
    if (data.resumeId === null) resumeId = null;
    else if (data.resumeId && data.resumeId !== current.resumeId) {
      resumeId = await ownedResumeId(userId, data.resumeId);
    }
    const row = await prisma.jobApplication.update({
      where: { id: current.id, userId },
      data: {
        ...formFields(data),
        resumeId,
        appliedAt: appliedAtFor(data.status, current.appliedAt),
      },
      include: WITH_RESUME,
    });
    return toDetails(row);
  });
}

/** Moves an application to another status, as the board's status menu does. */
export async function setApplicationStatus(id: string, status: ApplicationStatus) {
  return returnLimits(async (): Promise<ApplicationDetails> => {
    const userId = await getUserId();
    if (!APPLICATION_STATUSES.includes(status)) throw new InputError("Choose a status.");
    const current = await findOwned(userId, checkId(id));
    const row = await prisma.jobApplication.update({
      where: { id: current.id, userId },
      data: { status, appliedAt: appliedAtFor(status, current.appliedAt) },
      include: WITH_RESUME,
    });
    return toDetails(row);
  });
}

/** Removes an application. A linked resume stays as it is. */
export async function deleteApplication(id: string): Promise<void> {
  const userId = await getUserId();
  const { count } = await prisma.jobApplication.deleteMany({ where: { id: checkId(id), userId } });
  if (count === 0) throw new AppError("Application not found", { status: 404 });
}

/**
 * The job a resume is linked to, for the editor header. A resume linked to
 * more than one job names the one changed most recently.
 */
export async function getResumeJob(resumeId: string): Promise<ResumeJob | null> {
  const userId = await getUserId();
  if (typeof resumeId !== "string" || !resumeId) return null;
  return prisma.jobApplication.findFirst({
    where: { userId, resumeId },
    orderBy: { updatedAt: "desc" },
    select: { id: true, role: true, company: true },
  });
}

/**
 * Makes a resume for the job: copies one of the user's resumes, titled
 * "Role at Company" and holding the job's description (the source's own when
 * the job has none), and links the copy to the job in place of any resume
 * linked before. One transaction, so a copy is never left without its link.
 * The job's cover letter stays on the job, so from now on it uses the copy.
 */
export async function makeResumeForApplication(applicationId: string, sourceResumeId: string) {
  return returnLimits(async (): Promise<{ id: string }> => {
    const userId = await getUserId();
    const id = checkId(applicationId);
    if (typeof sourceResumeId !== "string" || !sourceResumeId) {
      throw new InputError("Choose a resume to start from.");
    }
    await enforceRateLimit("applications", userId);

    const application = await prisma.jobApplication.findFirst({
      where: { id, userId },
      select: { id: true, role: true, company: true, jobDescription: true },
    });
    if (!application) throw new AppError("Application not found", { status: 404 });
    const source = await prisma.resume.findUnique({
      where: { id: sourceResumeId, userId, isDeleted: false },
      include: COPY_SOURCE,
    });
    if (!source) throw new InputError("That resume isn't available any more. Choose another one.");
    // Copies count toward the plan's resume limit, as Duplicate does.
    await checkResumeLimit(userId);

    return prisma.$transaction(
      async (tx) => {
        const copy = await writeResumeCopy(tx, userId, source, {
          title: resumeTitleFor(application),
          jobDescription: application.jobDescription.trim()
            ? application.jobDescription
            : source.jobDescription,
        });
        // Deleted since it was read: throwing rolls the copy back too.
        const { count } = await tx.jobApplication.updateMany({
          where: { id: application.id, userId },
          data: { resumeId: copy.id },
        });
        if (count === 0) throw new AppError("Application not found", { status: 404 });
        return { id: copy.id };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  });
}
