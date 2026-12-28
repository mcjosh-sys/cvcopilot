"use server";

import { buildCoverLetterPrompt } from "@/features/ai/prompts/cover-letter.prompt";
import { meteredAICall, parseAIReply } from "@/features/ai/metered-call";
import { getMultiProvider } from "@/features/ai/providers/factory";
import { parseResume, stepsToAIResume } from "@/features/editor/helpers/resume-helpers";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import { RESUME_LISTS } from "@/features/resume/helpers/resume-lists";
import { returnLimits } from "@/lib/action-result";
import { prisma } from "@/lib/db";
import { AppError, InputError } from "@/lib/errors";
import { AIFeature } from "@/lib/generated/prisma";
import { parseAIJSON } from "@/lib/utils";
import { getUserId } from "@/server/action";
import {
  normalizeLetterDraft,
  parseDraftRequest,
  parseLetterInput,
  resumeHasMaterial,
  type DraftRequest,
  type LetterInput,
} from "../letter-fields";

/** A resume's letter as the editor shows it, with what the AI box starts from. */
export type CoverLetterDetails = {
  company: string;
  role: string;
  recipient: string;
  body: string;
  /** When it was last saved; null when the resume has no letter yet. */
  updatedAt: Date | null;
  /** The linked job's description, else the resume's own. */
  jobDescription: string;
};

function checkResumeId(id: unknown): string {
  if (typeof id !== "string" || !id) throw new AppError("Invalid resume", { status: 400 });
  return id;
}

/**
 * The resume, after checking the user owns it and it isn't deleted. Every
 * letter action starts here: a letter is reached only through its resume.
 */
async function ownedResume(userId: string, resumeId: string) {
  const resume = await prisma.resume.findUnique({
    where: { id: checkResumeId(resumeId), userId, isDeleted: false },
    select: { id: true, jobDescription: true },
  });
  if (!resume) throw new AppError("Resume not found", { status: 404 });
  return resume;
}

/**
 * The resume's letter. A resume without one gets an empty letter addressed to
 * the job it's linked to, if any; nothing is stored until the first save.
 */
export async function getCoverLetter(resumeId: string): Promise<CoverLetterDetails> {
  const userId = await getUserId();
  const resume = await ownedResume(userId, resumeId);
  const [letter, job] = await Promise.all([
    prisma.coverLetter.findUnique({ where: { resumeId: resume.id } }),
    prisma.jobApplication.findFirst({
      where: { userId, resumeId: resume.id },
      orderBy: { updatedAt: "desc" },
      select: { company: true, role: true, jobDescription: true },
    }),
  ]);
  return {
    company: letter?.company ?? job?.company ?? "",
    role: letter?.role ?? job?.role ?? "",
    recipient: letter?.recipient ?? "",
    body: letter?.body ?? "",
    updatedAt: letter?.updatedAt ?? null,
    jobDescription: job?.jobDescription.trim() ? job.jobDescription : (resume.jobDescription ?? ""),
  };
}

/**
 * Saves the letter, creating it on the first save. An upsert on the resume,
 * so two tabs saving a first draft at once both succeed. The resume row
 * isn't touched, so the resume's own autosave never sees a letter save.
 */
export async function saveCoverLetter(resumeId: string, input: LetterInput) {
  return returnLimits(async (): Promise<{ updatedAt: Date }> => {
    const userId = await getUserId();
    const data = parseLetterInput(input);
    const resume = await ownedResume(userId, resumeId);
    const saved = await prisma.coverLetter.upsert({
      where: { resumeId: resume.id },
      create: { ...data, userId, resumeId: resume.id },
      update: data,
      select: { updatedAt: true },
    });
    return saved;
  });
}

/**
 * Has the AI write a letter body from the saved resume and the job. Uses a
 * COVER_LETTER credit, given back if the AI fails or writes nothing. Returns
 * the draft only: the user keeps or discards it, and saving is separate.
 * A resume with nothing in its shown sections is refused before any credit.
 */
export async function writeCoverLetterDraft(resumeId: string, request: DraftRequest) {
  return returnLimits(async (): Promise<{ body: string }> => {
    const userId = await getUserId();
    const { company, role, jobDescription, tone } = parseDraftRequest(request);
    const stored = await prisma.resume.findUnique({
      where: { id: checkResumeId(resumeId), userId, isDeleted: false },
      include: RESUME_LISTS,
    });
    if (!stored) throw new AppError("Resume not found", { status: 404 });
    // The resume as the AI sees it everywhere else: the sections shown on
    // the page, without the header (the page prints the name and contact).
    const { steps } = parseResume(stored as unknown as RawResume);
    const resume = stepsToAIResume(steps.filter((s) => s.enabled && s.id !== "header"));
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
