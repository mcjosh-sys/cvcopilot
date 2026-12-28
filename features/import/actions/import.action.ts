"use server";

import { checkCvText } from "@/features/ai/input-limits";
import { meteredAICall, parseAIReply } from "@/features/ai/metered-call";
import { buildImportCvPrompt } from "@/features/ai/prompts/import.prompt";
import { getMultiProvider } from "@/features/ai/providers/factory";
import { returnLimits } from "@/lib/action-result";
import { InputError } from "@/lib/errors";
import { AIFeature } from "@/lib/generated/prisma";
import { checkResumeLimit } from "@/lib/subscription";
import { parseAIJSON } from "@/lib/utils";
import { getUserId } from "@/server/action";
import { isEmptyImport, normalizeImportedCv } from "../imported-cv";

/**
 * Reads the text of an uploaded CV into resume fields for the user to review.
 * Nothing is saved here: the resume is created only when the user accepts.
 * Uses one CV import credit, which is given back if the AI fails or finds no CV.
 */
export async function readImportedCv(cvText: string) {
  return returnLimits(async () => {
    const userId = await getUserId();
    const text = checkCvText(cvText);
    // A user at the resume limit couldn't save the result, so stop before a credit is used.
    await checkResumeLimit(userId);
    return meteredAICall(userId, AIFeature.IMPORT, "import", async () => {
      const response = await getMultiProvider().generate(buildImportCvPrompt(text), "analyze");
      const cv = parseAIReply(() => normalizeImportedCv(parseAIJSON(response)));
      if (isEmptyImport(cv)) {
        throw new InputError(
          "We couldn't find a CV in this file: no name, roles, schooling or skills. Check it's the right file, or start from a blank resume.",
        );
      }
      return cv;
    });
  });
}
