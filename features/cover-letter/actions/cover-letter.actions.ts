"use server";

import { buildCoverLetterPrompt } from "@/features/ai/prompts/cover-letter.prompt";
import { meteredAICall, parseAIReply } from "@/features/ai/metered-call";
import { resumeHasMaterial } from "@/features/ai/resume-material";
import { shownAIResume } from "@/features/ai/shown-resume";
import { getMultiProvider } from "@/features/ai/providers/factory";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import { BOARD_LIMIT } from "@/features/applications/application-fields";
import { RESUME_LISTS } from "@/features/resume/helpers/resume-lists";
import { returnLimits } from "@/lib/action-result";
import { prisma } from "@/lib/db";
import { AppError, InputError } from "@/lib/errors";
import { AIFeature } from "@/lib/generated/prisma";
import { parseAIJSON } from "@/lib/utils";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getUserId } from "@/server/action";
import {
  normalizeLetterDraft,
  parseDraftRequest,
  parseLetterInput,
  parseLetterJob,
  type DraftRequest,
  type LetterInput,
  type LetterJobInput,
} from "../letter-fields";

/** A job using the resume, for the letter view's "Letter for" picker. */
export type LetterJob = {
  id: string;
  company: string;
  role: string;
  /** Whether a letter has been written for it. */
  hasLetter: boolean;
};

/** A job's letter as the editor shows it, with what the AI box starts from. */
export type CoverLetterDetails = {
  jobId: string;
  /** The job's company and role: saving the letter saves them on the job. */
  company: string;
  role: string;
  recipient: string;
  body: string;
  /** When it was last saved; null when the job has no letter yet. */
  updatedAt: Date | null;
  /** The job's description, else the resume's own. */
  jobDescription: string;
};

/** The letter view for one resume: its jobs, newest first, and the letter shown. */
export type CoverLetterView = {
  jobs: LetterJob[];
  /** Null when no job uses the resume yet. */
  letter: CoverLetterDetails | null;
};

function checkId(id: unknown, what: "resume" | "job"): string {
  if (typeof id !== "string" || !id) throw new AppError(`Invalid ${what}`, { status: 400 });
  return id;
}

/**
 * The resume, after checking the user owns it and it isn't deleted. The
 * letter view and a new letter start here.
 */
async function ownedResume(userId: string, resumeId: string) {
  const resume = await prisma.resume.findUnique({
    where: { id: checkId(resumeId, "resume"), userId, isDeleted: false },
    select: { id: true, jobDescription: true },
  });
  if (!resume) throw new AppError("Resume not found", { status: 404 });
  return resume;
}

/** The job, after checking the user owns it. Every letter save and draft starts here. */
async function ownedJob(userId: string, jobId: string) {
  const job = await prisma.jobApplication.findFirst({
    where: { id: checkId(jobId, "job"), userId },
    select: { id: true, company: true, role: true, resumeId: true },
  });
  if (!job) throw new AppError("Job not found", { status: 404 });
  return job;
}

/**
 * The letter view for a resume: the jobs using it, newest first, and one
 * job's letter. That's `jobId` when it uses this resume, else the newest
 * job with a letter, else the newest job. A job without a letter gets an
 * empty one; nothing is stored until the first save.
 */
export async function getCoverLetterView(resumeId: string, jobId?: string | null): Promise<CoverLetterView> {
  const userId = await getUserId();
  const resume = await ownedResume(userId, resumeId);
  const rows = await prisma.jobApplication.findMany({
    where: { userId, resumeId: resume.id },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: BOARD_LIMIT,
    select: {
      id: true,
      company: true,
      role: true,
      jobDescription: true,
      coverLetter: { select: { recipient: true, body: true, updatedAt: true } },
    },
  });
  const written = (row: (typeof rows)[number]) => !!row.coverLetter?.body.trim();
  const shown = rows.find((row) => row.id === jobId) ?? rows.find(written) ?? rows[0];
  return {
    jobs: rows.map((row) => ({ id: row.id, company: row.company, role: row.role, hasLetter: written(row) })),
    letter: shown
      ? {
          jobId: shown.id,
          company: shown.company,
          role: shown.role,
          recipient: shown.coverLetter?.recipient ?? "",
          body: shown.coverLetter?.body ?? "",
          updatedAt: shown.coverLetter?.updatedAt ?? null,
          jobDescription: shown.jobDescription.trim() ? shown.jobDescription : (resume.jobDescription ?? ""),
        }
      : null,
  };
}

/**
 * Starts a letter for a job that isn't on the board yet: adds a Saved job
 * with this company and role, using this resume and its job description.
 * The letter itself is stored on the first save.
 */
export async function startCoverLetter(resumeId: string, input: LetterJobInput) {
  return returnLimits(async (): Promise<{ jobId: string }> => {
    const userId = await getUserId();
    const { company, role } = parseLetterJob(input);
    const resume = await ownedResume(userId, resumeId);
    await enforceRateLimit("applications", userId);
    const job = await prisma.jobApplication.create({
      data: { userId, company, role, resumeId: resume.id, jobDescription: resume.jobDescription ?? "" },
      select: { id: true },
    });
    return { jobId: job.id };
  });
}

/**
 * Saves the letter, creating it on the first save: an upsert on the job, so
 * two tabs saving a first draft at once both succeed. The company and role
 * are the job's, so a change to them is saved on the job in the same
 * transaction. The resume row is never touched, so the resume's own
 * autosave never sees a letter save.
 */
export async function saveCoverLetter(jobId: string, input: LetterInput) {
  return returnLimits(async (): Promise<{ updatedAt: Date }> => {
    const userId = await getUserId();
    const { company, role, recipient, body } = parseLetterInput(input);
    const job = await ownedJob(userId, jobId);
    const letter = prisma.coverLetter.upsert({
      where: { jobApplicationId: job.id },
      create: { userId, jobApplicationId: job.id, recipient, body },
      update: { recipient, body },
      select: { updatedAt: true },
    });
    if (company === job.company && role === job.role) return letter;
    const [, saved] = await prisma.$transaction([
      prisma.jobApplication.update({ where: { id: job.id, userId }, data: { company, role }, select: { id: true } }),
      letter,
    ]);
    return saved;
  });
}

/**
 * Has the AI write a letter body from the job's saved resume and the job.
 * Uses a COVER_LETTER credit, given back if the AI fails or writes nothing.
 * Returns the draft only: the user keeps or discards it, and saving is
 * separate. A resume with nothing in its shown sections is refused before
 * any credit.
 */
export async function writeCoverLetterDraft(jobId: string, request: DraftRequest) {
  return returnLimits(async (): Promise<{ body: string }> => {
    const userId = await getUserId();
    const { company, role, jobDescription, tone } = parseDraftRequest(request);
    const job = await ownedJob(userId, jobId);
    const stored = job.resumeId
      ? await prisma.resume.findUnique({
          where: { id: job.resumeId, userId, isDeleted: false },
          include: RESUME_LISTS,
        })
      : null;
    if (!stored) throw new AppError("Resume not found", { status: 404 });
    const resume = shownAIResume(stored as unknown as RawResume);
    // With nothing to cite, the AI writes about the gaps instead of a letter.
    // Refused before the rate limit or a credit is counted.
    if (!resumeHasMaterial(resume)) {
      throw new InputError(
        "Add your experience, projects or skills to the resume first. The letter only uses what the resume shows.",
      );
    }

    return meteredAICall(userId, AIFeature.COVER_LETTER, "coverLetter", async () => {
      const response = await getMultiProvider().generate(
        buildCoverLetterPrompt({ resume, jobDescription, company, role, tone }),
        "tailor",
      );
      const body = parseAIReply(() => normalizeLetterDraft(parseAIJSON(response)));
      if (!body) {
        throw new AppError("The AI wrote an empty letter", { code: "AI_EMPTY_LETTER" });
      }
      return { body };
    });
  });
}
