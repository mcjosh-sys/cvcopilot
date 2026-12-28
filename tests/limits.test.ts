import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { calls, fakeLimitModels, resetTables, tables } from "./fake-limit-tables";

let plan = "FREE";
mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    subscription: { findUnique: async () => ({ plan }) },
  },
}));

const { enforceRateLimit, RATE_LIMITS } = await import("@/lib/rate-limit");
const { reserveAIUsage } = await import("@/lib/subscription");
const { LimitReachedError, returnLimits, unwrapLimited } = await import("@/lib/action-result");
const { AppError, RateLimitError, UpgradeRequiredError } = await import("@/lib/errors");

const MINUTE = 60_000;
const at = (ms: number) => new Date(Math.floor(Date.now() / MINUTE) * MINUTE + ms);

beforeEach(() => {
  resetTables();
  plan = "FREE";
});

describe("enforceRateLimit", () => {
  test("allows the limit, then throws with the seconds left in the window", async () => {
    const limit = RATE_LIMITS.pdf.limit;
    for (let i = 0; i < limit; i++) await enforceRateLimit("pdf", "user_1", at(15_000));
    const error = await enforceRateLimit("pdf", "user_1", at(15_000)).catch((e) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.retryAfter).toBe(45);
    expect(error.message).toBe("Too many requests. Try again in 45 seconds.");
  });

  test("a new window starts fresh", async () => {
    for (let i = 0; i < RATE_LIMITS.pdf.limit; i++) await enforceRateLimit("pdf", "user_1", at(0));
    await expect(enforceRateLimit("pdf", "user_1", at(59_999))).rejects.toBeInstanceOf(RateLimitError);
    await enforceRateLimit("pdf", "user_1", at(MINUTE));
  });

  test("users and limits are counted separately", async () => {
    for (let i = 0; i < RATE_LIMITS.pdf.limit; i++) await enforceRateLimit("pdf", "user_1", at(0));
    await enforceRateLimit("pdf", "user_2", at(0));
    await enforceRateLimit("bullets", "user_1", at(0));
  });

  test("parallel requests can't get past the limit", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 25 }, () => enforceRateLimit("rewrite", "user_1", at(0))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(RATE_LIMITS.rewrite.limit);
    expect(tables.rateLimit).toHaveLength(1);
    expect(tables.rateLimit[0].count).toBe(RATE_LIMITS.rewrite.limit);
  });

  describe("old windows", () => {
    let random: ReturnType<typeof spyOn>;
    afterEach(() => random.mockRestore());

    test("are deleted now and then", async () => {
      random = spyOn(Math, "random").mockReturnValue(0);
      tables.rateLimit.push({ key: "pdf:user_1", windowStart: at(-2 * 86_400_000), count: 3 });
      await enforceRateLimit("pdf", "user_1", at(0));
      expect(calls.deleteMany).toBe(1);
      expect(tables.rateLimit.map((r) => r.count)).toEqual([1]);
    });

    test("are kept on most calls", async () => {
      random = spyOn(Math, "random").mockReturnValue(0.5);
      await enforceRateLimit("pdf", "user_1", at(0));
      expect(calls.deleteMany).toBe(0);
    });
  });
});

describe("reserveAIUsage", () => {
  test("a feature the plan doesn't include is refused without counting", async () => {
    const error = await reserveAIUsage("user_1", "REWRITE").catch((e) => e);
    expect(error).toBeInstanceOf(UpgradeRequiredError);
    expect(error.message).toBe("AI Rewrite requires a Pro plan.");
    expect(tables.usageRecord).toHaveLength(0);
  });

  test("uses credits until the month's are gone", async () => {
    await reserveAIUsage("user_1", "SUGGESTIONS");
    const error = await reserveAIUsage("user_1", "SUGGESTIONS").catch((e) => e);
    expect(error).toBeInstanceOf(UpgradeRequiredError);
    expect(error.message).toBe("You've used all 1 AI Suggestions credits for this month.");
    expect(error.usage).toEqual({ used: 1, limit: 1 });
  });

  test("parallel calls can't spend more than the limit", async () => {
    plan = "PRO";
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, () => reserveAIUsage("user_1", "TAILOR")),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    expect(tables.usageRecord).toHaveLength(1);
    expect(tables.usageRecord[0].count).toBe(10);
  });

  test("a refund gives the credit back, once", async () => {
    const reservation = await reserveAIUsage("user_1", "SUGGESTIONS");
    await reservation.refund();
    expect(tables.usageRecord[0].count).toBe(0);
    await reservation.refund();
    expect(tables.usageRecord[0].count).toBe(0);
    await reserveAIUsage("user_1", "SUGGESTIONS");
  });

  test("bullets have their own credits", async () => {
    await reserveAIUsage("user_1", "SUGGESTIONS");
    for (let i = 0; i < 20; i++) await reserveAIUsage("user_1", "BULLETS");
    await expect(reserveAIUsage("user_1", "BULLETS")).rejects.toThrow("used all 20 AI Bullet Converter credits");
  });
});

describe("returnLimits and unwrapLimited", () => {
  test("limits are returned with their message; other errors still throw", async () => {
    expect(await returnLimits(async () => 7)).toEqual({ ok: true, data: 7 });
    expect(await returnLimits(async () => { throw new RateLimitError(12.2); })).toEqual({
      ok: false,
      error: "Too many requests. Try again in 13 seconds.",
      retryAfter: 13,
    });
    expect(await returnLimits(async () => {
      throw new UpgradeRequiredError("Upgrade", { feature: "REWRITE", requiredPlan: "PRO" });
    })).toEqual({ ok: false, error: "Upgrade", upgrade: true });
    await expect(returnLimits(async () => { throw new AppError("boom"); })).rejects.toThrow("boom");
  });

  test("the client gets the data, or a warning-level error with the message", () => {
    expect(unwrapLimited({ ok: true, data: "x" })).toBe("x");
    const error = (() => {
      try {
        unwrapLimited({ ok: false, error: "Too many requests. Try again in 3 seconds.", retryAfter: 3 });
      } catch (e) {
        return e as InstanceType<typeof LimitReachedError>;
      }
    })();
    expect(error).toBeInstanceOf(LimitReachedError);
    expect(error).toBeInstanceOf(AppError);
    expect(error?.message).toBe("Too many requests. Try again in 3 seconds.");
    expect(error?.severity).toBe("warning");
    expect(error?.data).toEqual({ retryAfter: 3 });
  });
});
