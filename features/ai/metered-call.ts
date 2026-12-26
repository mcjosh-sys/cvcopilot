import { AppError } from "@/lib/errors";
import type { AIFeature } from "@/lib/generated/prisma";
import { enforceRateLimit, type RateLimitName } from "@/lib/rate-limit";
import { reserveAIUsage } from "@/lib/subscription";

/**
 * Runs one AI call for a signed-in user: counts it against the per-minute
 * limit, then uses a monthly credit, which is given back if the call or its
 * parsing fails. Neither limit lets the call reach the AI provider when it's
 * used up.
 */
export async function meteredAICall<T>(
  userId: string,
  feature: AIFeature,
  rateLimit: RateLimitName,
  call: () => Promise<T>,
): Promise<T> {
  await enforceRateLimit(rateLimit, userId);
  const reservation = await reserveAIUsage(userId, feature);
  try {
    return await call();
  } catch (error) {
    await reservation.refund();
    throw error;
  }
}

/** Parses an AI reply, turning a parse failure into an `AppError`. */
export function parseAIReply<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw new AppError("Failed to parse AI response", {
      code: "AI_RESPONSE_PARSE_ERROR",
      cause: error,
    });
  }
}
