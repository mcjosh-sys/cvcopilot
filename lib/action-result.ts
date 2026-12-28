import {
  AppError,
  isInputError,
  isRateLimitError,
  isUpgradeRequiredError,
} from "@/lib/errors";

/**
 * The result of an action that a plan or rate limit, or input it can't send
 * on, can stop.
 *
 * In production, Next.js hides the message of an error thrown by a server
 * action, so the user would only see "something went wrong". Limits are
 * returned instead, with a message that's safe to show.
 */
export type LimitedResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: string;
      retryAfter?: number;
      /** A plan limit: a higher plan would allow it. */
      upgrade?: true;
    };

/** Server: runs the action and returns plan, rate limit and input errors instead of throwing them. */
export async function returnLimits<T>(
  run: () => Promise<T>,
): Promise<LimitedResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    if (isRateLimitError(error)) {
      return { ok: false, error: error.message, retryAfter: error.retryAfter };
    }
    if (isUpgradeRequiredError(error)) {
      return { ok: false, error: error.message, upgrade: true };
    }
    if (isInputError(error)) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

/** A plan or rate limit stopped the action. The message is safe to show. */
export class LimitReachedError extends AppError {
  constructor(message: string, retryAfter?: number) {
    super(message, { retryAfter }, { severity: "warning" });
    this.name = "LimitReachedError";
  }
}

/** Client: the action's data, or a `LimitReachedError` that carries the limit message. */
export function unwrapLimited<T>(result: LimitedResult<T>): T {
  if (result.ok) return result.data;
  throw new LimitReachedError(result.error, result.retryAfter);
}
