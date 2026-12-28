"use server";

import { checkJobDescription } from "@/features/ai/input-limits";
import { meteredAICall, parseAIReply } from "@/features/ai/metered-call";
import { returnLimits } from "@/lib/action-result";
import { AIFeature } from "@/lib/generated/prisma";
import { parseAIJSON } from "@/lib/utils";
import { getUserId } from "@/server/action";
import { AIResume } from "../prompts";
import {
  AISuggestion,
  AtsContext,
  buildSuggestionPrompt,
} from "../prompts/suggestion.prompt";
import { getMultiProvider } from "../providers/factory";

/** The findings come from the client: keep only short strings, and only a few. */
function cleanAtsContext(context: unknown): AtsContext | undefined {
  if (!context || typeof context !== "object") return undefined;
  const list = (value: unknown, max: number) =>
    Array.isArray(value)
      ? value
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.replace(/\s+/g, " ").trim().slice(0, 200))
          .filter(Boolean)
          .slice(0, max)
      : [];
  const { missingKeywords, issues } = context as Record<string, unknown>;
  return { missingKeywords: list(missingKeywords, 12), issues: list(issues, 8) };
}

export async function getAISuggestions(
  resume: AIResume,
  jobDescription: string,
  atsContext?: AtsContext,
) {
  return returnLimits(async () => {
    const userId = await getUserId();
    checkJobDescription(jobDescription);
    return meteredAICall(userId, AIFeature.SUGGESTIONS, "suggestions", async () => {
      const response = await getMultiProvider().generate(
        buildSuggestionPrompt(jobDescription, resume, cleanAtsContext(atsContext)),
        "suggestion",
      );
      return parseAIReply(() => parseAIJSON<AISuggestion[]>(response));
    });
  });
}
