import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeLimitModels, resetTables, tables } from "./fake-limit-tables";

let plan = "PRO";
let reply = "{}";
let providerCalls = 0;

mock.module("@/lib/db", () => ({
  prisma: { ...fakeLimitModels, subscription: { findUnique: async () => ({ plan }) } },
}));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
mock.module("@/features/ai/providers/factory", () => ({
  getMultiProvider: () => ({
    generate: async () => {
      providerCalls++;
      return reply;
    },
  }),
}));

const { rewriteResume, tailorResume, convertToBullets } = await import("@/features/ai/actions/rewrite.action");
const { getAISuggestions } = await import("@/features/ai/actions/suggestion.action");
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const used = (feature: string) => tables.usageRecord.find((r) => r.feature === feature)?.count ?? 0;

beforeEach(() => {
  resetTables();
  plan = "PRO";
  reply = `[{"id":"summary","heading":"Summary","content":{"summary":"<p>Hi</p>"}}]`;
  providerCalls = 0;
});

describe("metered AI actions", () => {
  test("a successful call uses one credit", async () => {
    const result = await rewriteResume([]);
    expect(result).toEqual({ ok: true, data: [{ id: "summary", heading: "Summary", content: { summary: "<p>Hi</p>" } }] });
    expect(used("REWRITE")).toBe(1);
    expect(providerCalls).toBe(1);
  });

  test("a plan without the feature gets the message and no AI call", async () => {
    plan = "FREE";
    expect(await tailorResume("Job", [])).toEqual({ ok: false, error: "AI Tailor to Job requires a Pro plan." });
    expect(providerCalls).toBe(0);
  });

  test("when the month's credits are gone, the AI isn't called", async () => {
    plan = "FREE";
    reply = "[]";
    expect((await getAISuggestions([], "Job")).ok).toBe(true);
    expect(await getAISuggestions([], "Job")).toEqual({
      ok: false,
      error: "You've used all 1 AI Suggestions credits for this month.",
    });
    expect(providerCalls).toBe(1);
  });

  test("a reply that doesn't parse gives the credit back, and still throws", async () => {
    reply = "Sorry, I can't do that.";
    await expect(rewriteResume([])).rejects.toThrow("Failed to parse AI response");
    expect(used("REWRITE")).toBe(0);
  });

  test("too many calls in a minute are stopped before the AI and before using credits", async () => {
    const limit = RATE_LIMITS.rewrite.limit;
    reply = "nope"; // failures don't use credits, so only the rate limit stops these
    for (let i = 0; i < limit; i++) await rewriteResume([]).catch(() => {});
    const result = await rewriteResume([]);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/^Too many requests\. Try again in \d+ seconds?\.$/);
    expect(!result.ok && result.retryAfter).toBeGreaterThan(0);
    expect(providerCalls).toBe(limit);
    expect(used("REWRITE")).toBe(0);
  });

  test("bullets use their own credits", async () => {
    plan = "FREE";
    reply = "<ul><li>One</li></ul>";
    expect(await convertToBullets("One.")).toEqual({ ok: true, data: "<ul><li>One</li></ul>" });
    expect(used("BULLETS")).toBe(1);
    expect(used("SUGGESTIONS")).toBe(0);
  });

  test("bad bullet input is refused before any limit or AI call", async () => {
    await expect(convertToBullets("x".repeat(50_001))).rejects.toThrow("too long");
    await expect(convertToBullets(42 as unknown as string)).rejects.toThrow("Invalid description");
    expect(tables.rateLimit).toHaveLength(0);
    expect(providerCalls).toBe(0);
  });
});
