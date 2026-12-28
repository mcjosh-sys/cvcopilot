import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeLimitModels, resetTables, tables } from "./fake-limit-tables";

let plan = "FREE";
let resumes = 0;
let reply = "{}";
let prompts: { role: string; content: string }[][] = [];

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    subscription: { findUnique: async () => ({ plan }) },
    resume: { count: async () => resumes },
  },
}));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
mock.module("@/features/ai/providers/factory", () => ({
  getMultiProvider: () => ({
    generate: async (messages: { role: string; content: string }[]) => {
      prompts.push(messages);
      return reply;
    },
  }),
}));

const { readImportedCv } = await import("@/features/import/actions/import.action");
const { AI_LIMITS } = await import("@/lib/plans");
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const CV_TEXT = "Ada Okafor\nFrontend Engineer\nPaylane, 2022 to now\n- Led the migration of 40 screens to Next.js.\nSkills: React, TypeScript";
const used = () => tables.usageRecord.find((r) => r.feature === "IMPORT")?.count ?? 0;

beforeEach(() => {
  resetTables();
  plan = "FREE";
  resumes = 0;
  prompts = [];
  reply = JSON.stringify({
    firstName: "Ada",
    lastName: "Okafor",
    jobTitle: "Frontend Engineer",
    experience: [{ position: "Frontend Engineer", company: "Paylane", startDate: "2022", isCurrent: true, bullets: ["Led the migration of 40 screens to Next.js."] }],
    skills: [{ name: "React" }, { name: "TypeScript" }],
  });
});

describe("readImportedCv", () => {
  test("returns the cleaned CV and uses one import credit", async () => {
    const result = await readImportedCv(CV_TEXT);
    expect(result.ok).toBe(true);
    const cv = result.ok ? result.data : null;
    expect(cv).toMatchObject({ firstName: "Ada", jobTitle: "Frontend Engineer" });
    expect(cv!.experience[0]).toMatchObject({ company: "Paylane", startDate: "2022-01-01", isCurrent: true });
    expect(cv!.skills.map((s) => s.name)).toEqual(["React", "TypeScript"]);
    expect(used()).toBe(1);
    expect(prompts[0].find((m) => m.role === "user")!.content).toContain(`<cv_text>\n${CV_TEXT}\n</cv_text>`);
  });

  test("Free gets its own import credits, separate from suggestions", async () => {
    for (let i = 0; i < AI_LIMITS.FREE.IMPORT; i++) expect((await readImportedCv(CV_TEXT)).ok).toBe(true);
    expect(await readImportedCv(CV_TEXT)).toEqual({
      ok: false,
      error: `You've used all ${AI_LIMITS.FREE.IMPORT} CV import credits for this month.`,
      upgrade: true,
    });
    expect(prompts).toHaveLength(AI_LIMITS.FREE.IMPORT);
    expect(tables.usageRecord.find((r) => r.feature === "SUGGESTIONS")).toBeUndefined();
  });

  test("text that can't be a CV is refused before any credit or AI call", async () => {
    expect(await readImportedCv("Scanned page")).toEqual({
      ok: false,
      error: expect.stringContaining("scan or a photo"),
    });
    expect((await readImportedCv("x".repeat(30_001))).ok).toBe(false);
    await expect(readImportedCv(42 as unknown as string)).rejects.toThrow("Invalid CV text");
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
  });

  test("a Free user at the resume limit is told before a credit is used", async () => {
    resumes = 2;
    expect(await readImportedCv(CV_TEXT)).toEqual({
      ok: false,
      error: "You've reached your 2-resume limit on the Free plan.",
      upgrade: true,
    });
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
    plan = "PRO";
    expect((await readImportedCv(CV_TEXT)).ok).toBe(true);
  });

  test("a reply with no CV in it gives the credit back and says so", async () => {
    reply = JSON.stringify({ summary: "Nothing useful", skills: [] });
    expect(await readImportedCv(CV_TEXT)).toEqual({
      ok: false,
      error: expect.stringContaining("couldn't find a CV in this file"),
    });
    expect(used()).toBe(0);
  });

  test("a reply that doesn't parse gives the credit back", async () => {
    reply = "Sorry, I can't help with that.";
    await expect(readImportedCv(CV_TEXT)).rejects.toThrow("Failed to parse AI response");
    expect(used()).toBe(0);
  });

  test("bursts are stopped by the per-minute limit", async () => {
    plan = "PRO";
    for (let i = 0; i < RATE_LIMITS.import.limit; i++) expect((await readImportedCv(CV_TEXT)).ok).toBe(true);
    const result = await readImportedCv(CV_TEXT);
    expect(!result.ok && result.error).toMatch(/^Too many requests/);
    expect(prompts).toHaveLength(RATE_LIMITS.import.limit);
  });
});
