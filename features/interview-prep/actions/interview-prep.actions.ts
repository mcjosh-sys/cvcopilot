"use server";

import { meteredAICall, parseAIReply } from "@/features/ai/metered-call";
import { buildInterviewPrepPrompt } from "@/features/ai/prompts/interview-prep.prompt";
import { getMultiProvider } from "@/features/ai/providers/factory";
import { resumeHasMaterial } from "@/features/ai/resume-material";
import { shownAIResume } from "@/features/ai/shown-resume";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import { RESUME_LISTS } from "@/features/resume/helpers/resume-lists";
import { returnLimits } from "@/lib/action-result";
import { prisma } from "@/lib/db";
import { AppError, InputError } from "@/lib/errors";
import { AIFeature } from "@/lib/generated/prisma";
import { parseAIJSON } from "@/lib/utils";
import { getUserId } from "@/server/action";
import {
  normalizePrep,
  parseAnswer,
  promptEvidence,
  storedAnswers,
  storedQuestions,
  type PrepQuestion,
} from "../prep-fields";

type ResumeOption = { id: string; title: string };

/** A resume as the page lists it, as the board names one with no title. */
const resumeOption = ({ id, title }: { id: string; title: string | null }): ResumeOption => ({
  id,
  title: title || "Untitled resume",
});

/** A written set of questions, with the user's answers so far. */
export type PrepDetails = {
  /** The resume they were written from; null once it's deleted. */
  resume: ResumeOption | null;
  questions: PrepQuestion[];
  /** Question id -> the user's answer notes. */
  answers: Record<string, string>;
  writtenAt: Date;
};

/** Everything the interview prep page shows for one job. */
export type InterviewPrepDetails = {
  job: {
    id: string;
    company: string;
    role: string;
    hasJobDescription: boolean;
    /** The resume linked to the job, if it's still there. */
    resumeId: string | null;
  };
  /** The user's resumes, most recently edited first, to write from. */
  resumes: ResumeOption[];
  prep: PrepDetails | null;
};

function checkId(id: unknown, what: string): string {
  if (typeof id !== "string" || !id) throw new AppError(`${what} not found`, { status: 404 });
  return id;
}

/** The job, after checking the user owns it. A prep is only reached through its job. */
async function ownedJob(userId: string, jobId: unknown) {
  const job = await prisma.jobApplication.findFirst({
    where: { id: checkId(jobId, "Application"), userId },
    select: { id: true, company: true, role: true, jobDescription: true, resumeId: true },
  });
  if (!job) throw new AppError("Application not found", { status: 404 });
  return job;
}

type StoredPrep = { questions: unknown; answers: unknown; writtenAt: Date };

function prepDetails(prep: StoredPrep, resume: ResumeOption | null): PrepDetails {
  const questions = storedQuestions(prep.questions);
  return { resume, questions, answers: storedAnswers(prep.answers, questions), writtenAt: prep.writtenAt };
}

export async function getInterviewPrep(jobId: string): Promise<InterviewPrepDetails> {
  const userId = await getUserId();
  const job = await ownedJob(userId, jobId);
  const [prep, resumes] = await Promise.all([
    prisma.interviewPrep.findUnique({
      where: { jobApplicationId: job.id, userId },
      select: {
        questions: true,
        answers: true,
        writtenAt: true,
        resume: { select: { id: true, title: true, isDeleted: true } },
      },
    }),
    prisma.resume.findMany({
      where: { userId, isDeleted: false },
      select: { id: true, title: true },
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  const live = (id: string | null | undefined) => (id && resumes.some((r) => r.id === id) ? id : null);
  return {
    job: {
      id: job.id,
      company: job.company,
      role: job.role,
      hasJobDescription: job.jobDescription.trim() !== "",
      resumeId: live(job.resumeId),
    },
    resumes: resumes.map(resumeOption),
    prep: prep ? prepDetails(prep, prep.resume && !prep.resume.isDeleted ? resumeOption(prep.resume) : null) : null,
  };
}

/**
 * Has the AI write questions for the job from one of the user's resumes, and
 * stores them in place of any earlier set, with the answers cleared. Uses an
 * INTERVIEW_PREP credit, given back when the AI fails or writes nothing usable;
 * then the earlier set is left as it was.
 *
 * Refused before the rate limit or a credit: a job or resume that isn't the
 * user's (or is deleted), a job without a description, and a resume with
 * nothing in its shown sections.
 */
export async function writeInterviewPrep(jobId: string, request: { resumeId: string }) {
  return returnLimits(async (): Promise<PrepDetails> => {
    const userId = await getUserId();
    const job = await ownedJob(userId, jobId);
    const stored = await prisma.resume.findUnique({
      where: { id: checkId(request?.resumeId, "Resume"), userId, isDeleted: false },
      include: RESUME_LISTS,
    });
    if (!stored) throw new AppError("Resume not found", { status: 404 });
    if (!job.jobDescription.trim()) {
      throw new InputError("Add the job description to this job first. The questions are written from it.");
    }
    const shown = shownAIResume(stored as unknown as RawResume);
    if (!resumeHasMaterial(shown)) {
      throw new InputError(
        "Add your experience, projects or skills to the resume first. The questions use what the resume shows.",
      );
    }
    const { resume, evidence, omitted } = promptEvidence(shown);

    return meteredAICall(userId, AIFeature.INTERVIEW_PREP, "interviewPrep", async () => {
      const response = await getMultiProvider().generate(
        buildInterviewPrepPrompt({
          resume,
          omitted,
          jobDescription: job.jobDescription,
          company: job.company,
          role: job.role,
        }),
        "tailor",
      );
      const questions = parseAIReply(() => normalizePrep(parseAIJSON(response), evidence));
      if (questions.length === 0) {
        throw new AppError("The AI wrote no usable questions", { code: "AI_EMPTY_PREP" });
      }
      // Written only now, so a failed reply leaves the earlier set alone.
      const data = { resumeId: stored.id, questions, answers: {}, writtenAt: new Date() };
      const saved = await prisma.interviewPrep.upsert({
        where: { jobApplicationId: job.id },
        create: { ...data, userId, jobApplicationId: job.id },
        update: data,
        select: { questions: true, answers: true, writtenAt: true },
      });
      return prepDetails(saved, resumeOption(stored));
    });
  });
}

const STALE_QUESTION =
  "This question isn't in your current set any more. New questions may have been written in another tab: reload the page to see them.";

/**
 * Saves the user's answer to one question; empty text removes it. One UPDATE
 * that sets a single key, so saves of different questions (two tabs, or a
 * save racing the one on leaving the page) never overwrite each other: when
 * two meet, Postgres re-checks the WHERE against the newer row. Saving to a
 * question that isn't in the current set (an earlier set, someone else's
 * job) changes nothing and says to reload.
 */
export async function saveInterviewAnswer(jobId: string, questionId: string, answer: string) {
  return returnLimits(async (): Promise<{ saved: true }> => {
    const userId = await getUserId();
    const { questionId: id, text } = parseAnswer(questionId, answer);
    const job = checkId(jobId, "Question");
    const updated = await prisma.$executeRaw`
      UPDATE "interview_preps"
         SET "answers" = CASE WHEN ${text}::text = ''
                              THEN "answers" - ${id}::text
                              ELSE jsonb_set("answers", ARRAY[${id}::text], to_jsonb(${text}::text))
                         END,
             "updatedAt" = CURRENT_TIMESTAMP
       WHERE "jobApplicationId" = ${job}
         AND "userId" = ${userId}
         AND EXISTS (SELECT 1 FROM jsonb_array_elements("questions") AS q WHERE q->>'id' = ${id}::text)`;
    // Most often the questions were rewritten in another tab. Returned as a
    // message, since Next hides the text of a thrown error in production.
    if (updated === 0) throw new InputError(STALE_QUESTION);
    return { saved: true };
  });
}
