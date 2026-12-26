"use server";

import { meteredAICall, parseAIReply } from "@/features/ai/metered-call";
import { returnLimits } from "@/lib/action-result";
import { AppError } from "@/lib/errors";
import { AIFeature } from "@/lib/generated/prisma";
import { parseAIHTML, parseAIJSON } from "@/lib/utils";
import { getUserId } from "@/server/action";
import { AIResume } from "../prompts";
import {
  buildConvertToBulletsPrompt,
  buildRewriteResumePrompt,
  buildTailorToJobPrompt,
} from "../prompts/rewrite.prompt";
import { getMultiProvider } from "../providers/factory";

export async function rewriteResume(resume: AIResume) {
  return returnLimits(async () => {
    const userId = await getUserId();
    return meteredAICall(userId, AIFeature.REWRITE, "rewrite", async () => {
      const response = await getMultiProvider().generate(
        buildRewriteResumePrompt(resume),
        "rewrite",
      );
      return parseAIReply(() => parseAIJSON<AIResume>(response));
    });
  });
}

export async function tailorResume(jobDescription: string, resume: AIResume) {
  return returnLimits(async () => {
    const userId = await getUserId();
    return meteredAICall(userId, AIFeature.TAILOR, "tailor", async () => {
      const response = await getMultiProvider().generate(
        buildTailorToJobPrompt(jobDescription, resume),
        "analyze",
      );
      return parseAIReply(() => parseAIJSON<AIResume>(response));
    });
  });
}

/** Longest description sent to the AI to split into bullets. */
const MAX_BULLETS_SOURCE_LENGTH = 50_000;

/**
 * Splits a description into bullets while an AI suggestion is applied. It has
 * its own monthly credits (BULLETS), separate from the suggestions.
 */
export async function convertToBullets(content: string) {
  return returnLimits(async () => {
    const userId = await getUserId();
    if (typeof content !== "string") {
      throw new AppError("Invalid description", { status: 400 });
    }
    if (content.length > MAX_BULLETS_SOURCE_LENGTH) {
      throw new AppError("This description is too long to split into bullets", {
        status: 400,
      });
    }
    return meteredAICall(userId, AIFeature.BULLETS, "bullets", async () => {
      const response = await getMultiProvider().generate(
        buildConvertToBulletsPrompt({ content }),
        "rewrite",
      );
      return parseAIReply(() => parseAIHTML(response));
    });
  });
}
