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
import { AIFeature, type ApplicationStatus } from "@/lib/generated/prisma";
import { parseAIJSON } from "@/lib/utils";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getUserId } from "@/server/action";
import {
  normalizeLetterDraft,
  parseDraftRequest,
  parseLetterInput,
  parseLetterJob,
  wordCount,
  type DraftRequest,
  type LetterInput,
  type LetterJobInput,
} from "../letter-fields";
import { LETTER_RESUME_SELECT, toLetterResume, type LetterResume } from "../letter-resume";

/** A resume the user can pick for a job. */
export type ResumeChoice = { id: string; title: string };

/** A job's cover letter page: the job, its letter and the resume it takes its look from. */
export type CoverLetterDetails = {
  jobId: string;
  /** The job's company and role: saving the letter saves them on the job. */
  company: string;
  role: string;
  /** Empty until the first save. */
  recipient: string;
  body: string;
  /** What the AI box starts from: the job's description, else the resume's own. */
  jobDescription: string;
  /** The job's resume. Null when it has none, or it was deleted. */
  resume: LetterResume | null;
  /** The user's resumes, most recently edited first, to change or choose the job's. */
  resumes: ResumeChoice[];
};

/** A written letter, as the Cover letters page lists it. */
export type LetterRow = {
  jobId: string;
  company: string;
  role: string;
  status: ApplicationStatus;
  /** The job's resume. Null when it has none, or it was deleted. */
  resumeTitle: string | null;
  words: number;
  updatedAt: Date;
};

/** A job the New cover letter dialog can start a letter for. */
export type LetterlessJob = { id: string; company: string; role: string };

/** The Cover letters page: the written letters, and what a new one can be for. */
export type CoverLettersPage = {
  /** Letters with words in them, most recently edited first. */
  letters: LetterRow[];
  /** Jobs with no letter yet, or an emptied one, most recently changed first. */
  jobsWithoutLetter: LetterlessJob[];
  /** For a letter to a new job. */
  resumes: ResumeChoice[];
};

function checkId(id: unknown, what: "resume" | "job"): string {
  if (typeof id !== "string" || !id) throw new AppError(`Invalid ${what}`, { status: 400 });
  return id;
}

/**
 * The resume, after checking the user owns it and it isn't deleted. A new
 * letter starts here.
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
 * A job's cover letter page. A job without a letter gets an empty one;
 * nothing is stored until the first save. Only the resume's header goes to
 * the page, as that's all the letter prints.
 */
export async function getCoverLetter(jobId: string): Promise<CoverLetterDetails> {
  const userId = await getUserId();
  const job = await prisma.jobApplication.findFirst({
    where: { id: checkId(jobId, "job"), userId },
    select: {
      id: true,
      company: true,
      role: true,
      jobDescription: true,
      resume: { select: { ...LETTER_RESUME_SELECT, userId: true, isDeleted: true, jobDescription: true } },
      coverLetter: { select: { recipient: true, body: true } },
    },
  });
  if (!job) throw new AppError("Job not found", { status: 404 });
  // A deleted resume counts as none.
  const resume = job.resume && job.resume.userId === userId && !job.resume.isDeleted ? job.resume : null;
  const resumes = await liveResumes(userId);
  return {
    jobId: job.id,
    company: job.company,
    role: job.role,
    recipient: job.coverLetter?.recipient ?? "",
    body: job.coverLetter?.body ?? "",
    jobDescription: job.jobDescription.trim() ? job.jobDescription : (resume?.jobDescription ?? ""),
    resume: resume ? toLetterResume(resume) : null,
    resumes,
  };
}

/** The user's resumes, most recently edited first. */
async function liveResumes(userId: string): Promise<ResumeChoice[]> {
  const rows = await prisma.resume.findMany({
    where: { userId, isDeleted: false },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { id: true, title: true },
  });
  return rows.map((row) => ({ id: row.id, title: row.title || "Untitled resume" }));
}

/**
 * The Cover letters page. A letter counts once it has words in it; saved
 * bodies are tidied, so an emptied one is stored as "", and its job can
 * start a letter again.
 */
export async function getCoverLettersPage(): Promise<CoverLettersPage> {
  const userId = await getUserId();
  const [letters, jobs, resumes] = await Promise.all([
    prisma.coverLetter.findMany({
      where: { userId, body: { not: "" } },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: BOARD_LIMIT,
      select: {
        body: true,
        updatedAt: true,
        jobApplication: {
          select: {
            id: true,
            company: true,
            role: true,
            status: true,
            resume: { select: { userId: true, title: true, isDeleted: true } },
          },
        },
      },
    }),
    prisma.jobApplication.findMany({
      where: { userId, OR: [{ coverLetter: { is: null } }, { coverLetter: { is: { body: "" } } }] },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: BOARD_LIMIT,
      select: { id: true, company: true, role: true },
    }),
    liveResumes(userId),
  ]);
  return {
    letters: letters.map(({ body, updatedAt, jobApplication: job }) => {
      const resume = job.resume && job.resume.userId === userId && !job.resume.isDeleted ? job.resume : null;
      return {
        jobId: job.id,
        company: job.company,
        role: job.role,
        status: job.status,
        resumeTitle: resume ? resume.title || "Untitled resume" : null,
        words: wordCount(body),
        updatedAt,
      };
    }),
    jobsWithoutLetter: jobs,
    resumes,
  };
}

/**
 * Sets the job's resume from its letter page, and returns that resume's look
 * for the preview. It's the job's one resume, the same field as on the
 * board: the letter takes its look from it and the AI writes from it.
 */
export async function setLetterResume(jobId: string, resumeId: string) {
  return returnLimits(async (): Promise<LetterResume> => {
    const userId = await getUserId();
    const job = await ownedJob(userId, jobId);
    const resume = await prisma.resume.findFirst({
      where: { id: checkId(resumeId, "resume"), userId, isDeleted: false },
      select: LETTER_RESUME_SELECT,
    });
    if (!resume) throw new InputError("That resume isn't available any more. Choose another one.");
    await prisma.jobApplication.update({
      where: { id: job.id, userId },
      data: { resumeId: resume.id },
      select: { id: true },
    });
    return toLetterResume(resume);
  });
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
