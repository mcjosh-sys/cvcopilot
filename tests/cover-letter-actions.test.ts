import { beforeEach, describe, expect, mock, test } from "bun:test";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import type { PromptMessages } from "@/features/ai/prompts";
import { COLUMNS } from "./fake-resume-db";
import { fakeLimitModels, resetTables, tables } from "./fake-limit-tables";
import { lexicalBullets } from "./lexical-fixture";

type Row = Record<string, unknown>;

let userId = "user_1";
let plan = "PRO";
let reply = "";
let prompts: PromptMessages[] = [];
let resumes: Row[] = [];
let letters: Row[] = [];
let applications: Row[] = [];
let clock = Date.parse("2026-12-28T10:00:00.000Z");

const matches = (row: Row, where: Row) => Object.entries(where).every(([key, value]) => row[key] === value);
const pick = (row: Row, select?: Record<string, boolean>) =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };

const LETTER_COLUMNS = new Set(COLUMNS.CoverLetter.map((c) => c.name));

/** A row as Postgres would store it: defaults filled in, unknown columns refused. */
function checkLetterColumns(data: Row) {
  for (const key of Object.keys(data)) {
    if (!LETTER_COLUMNS.has(key)) throw new Error(`Unknown argument \`${key}\` for CoverLetter`);
  }
}

const coverLetter = {
  findUnique: async ({ where }: { where: Row }) => {
    const row = letters.find((r) => matches(r, where));
    return row ? { ...row } : null;
  },
  upsert: async ({ where, create, update, select }: { where: Row; create: Row; update: Row; select?: Record<string, boolean> }) => {
    checkLetterColumns(create);
    checkLetterColumns(update);
    const updatedAt = new Date((clock += 1000));
    let row = letters.find((r) => matches(r, where));
    if (row) Object.assign(row, update, { updatedAt });
    else {
      row = { id: `letter_${letters.length + 1}`, company: "", role: "", recipient: "", body: "", ...create, createdAt: updatedAt, updatedAt };
      letters.push(row);
    }
    return pick(row, select);
  },
};

const resume = {
  findUnique: async ({ where, select }: { where: Row; select?: Record<string, boolean>; include?: unknown }) => {
    const row = resumes.find((r) => matches(r, where));
    return row ? pick(row, select) : null;
  },
};

const jobApplication = {
  findFirst: async ({ where, select }: { where: Row; select?: Record<string, boolean> }) => {
    const row = applications.find((r) => matches(r, where));
    return row ? pick(row, select) : null;
  },
};

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    subscription: { findUnique: async () => ({ plan }) },
    resume,
    coverLetter,
    jobApplication,
  },
}));
mock.module("@/server/action", () => ({ getUserId: async () => userId }));
mock.module("@/features/ai/providers/factory", () => ({
  getMultiProvider: () => ({
    generate: async (messages: PromptMessages) => {
      prompts.push(messages);
      return reply;
    },
  }),
}));

const { getCoverLetter, saveCoverLetter, writeCoverLetterDraft } = await import(
  "@/features/cover-letter/actions/cover-letter.actions"
);
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const used = () => tables.usageRecord.find((r) => r.feature === "COVER_LETTER")?.count ?? 0;

/** A stored resume with its lists, as `include: RESUME_LISTS` returns it. */
function storedResume(extra: Row = {}): Row {
  return {
    id: "resume_1",
    userId: "user_1",
    isDeleted: false,
    title: "Frontend CV",
    template: "aurora",
    firstName: "Ada",
    lastName: "Okafor",
    email: "ada@example.com",
    jobTitle: ["Frontend Engineer"],
    summary: "<p>Frontend engineer building payment dashboards at Paystack.</p>",
    jobDescription: "The resume's own job description",
    ...Object.fromEntries(CHILD_LISTS.map((list) => [list, []])),
    ...extra,
  };
}

const DRAFT = {
  company: "Flutterwave",
  role: "Senior Frontend Engineer",
  jobDescription: "Senior Frontend Engineer. React, TypeScript, payments.",
  tone: "formal" as const,
};

beforeEach(() => {
  userId = "user_1";
  plan = "PRO";
  reply = JSON.stringify({
    paragraphs: ["Dear Hiring Manager,", "I build payment dashboards at Paystack.", "I'd welcome a conversation.", "Yours faithfully, Ada"],
  });
  prompts = [];
  resumes = [storedResume()];
  letters = [];
  applications = [];
  resetTables();
});

describe("getCoverLetter", () => {
  test("a resume with no letter gets an empty one and its own job description", async () => {
    expect(await getCoverLetter("resume_1")).toEqual({
      company: "",
      role: "",
      recipient: "",
      body: "",
      updatedAt: null,
      jobDescription: "The resume's own job description",
    });
  });

  test("with no letter yet, it's addressed to the linked job and uses its description", async () => {
    applications = [{ userId: "user_1", resumeId: "resume_1", company: "Paystack", role: "Engineer", jobDescription: "The job's description" }];
    expect(await getCoverLetter("resume_1")).toMatchObject({
      company: "Paystack",
      role: "Engineer",
      body: "",
      jobDescription: "The job's description",
    });
  });

  test("a saved letter keeps its own company and role", async () => {
    applications = [{ userId: "user_1", resumeId: "resume_1", company: "Paystack", role: "Engineer", jobDescription: "" }];
    letters = [{ resumeId: "resume_1", userId: "user_1", company: "Kuda", role: "Lead", recipient: "Ms Bello", body: "Hello.", updatedAt: new Date(clock) }];
    expect(await getCoverLetter("resume_1")).toMatchObject({
      company: "Kuda",
      role: "Lead",
      recipient: "Ms Bello",
      body: "Hello.",
      // The job has no description, so the resume's own is used.
      jobDescription: "The resume's own job description",
    });
  });

  test("another user's resume, or a deleted one, is not found", async () => {
    resumes = [storedResume({ userId: "user_2" })];
    await expect(getCoverLetter("resume_1")).rejects.toThrow("Resume not found");
    resumes = [storedResume({ isDeleted: true })];
    await expect(getCoverLetter("resume_1")).rejects.toThrow("Resume not found");
  });
});

describe("saveCoverLetter", () => {
  test("the first save creates the letter and later saves update the same one", async () => {
    const first = await saveCoverLetter("resume_1", { company: "Paystack", body: "One.\r\n\r\n\r\nTwo." });
    expect(first.ok).toBe(true);
    const second = await saveCoverLetter("resume_1", { company: "Paystack", recipient: "Ms Bello", body: "One." });
    expect(second.ok).toBe(true);
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({
      userId: "user_1",
      resumeId: "resume_1",
      company: "Paystack",
      recipient: "Ms Bello",
      body: "One.",
    });
  });

  test("paragraphs are made regular on save", async () => {
    await saveCoverLetter("resume_1", { body: "One.\r\n\r\n\r\nTwo.\n" });
    expect(letters[0].body).toBe("One.\n\nTwo.");
  });

  test("a letter over the cap comes back as a message, and nothing is stored", async () => {
    expect(await saveCoverLetter("resume_1", { body: "z".repeat(6_001) })).toEqual({
      ok: false,
      error: "Keep the letter under 6,000 characters.",
    });
    expect(letters).toEqual([]);
  });

  test("another user's resume is not found, and nothing is stored", async () => {
    resumes = [storedResume({ userId: "user_2" })];
    await expect(saveCoverLetter("resume_1", { body: "Hi" })).rejects.toThrow("Resume not found");
    expect(letters).toEqual([]);
  });
});

describe("writeCoverLetterDraft", () => {
  test("returns the cleaned draft, uses one credit and saves nothing", async () => {
    expect(await writeCoverLetterDraft("resume_1", DRAFT)).toEqual({
      ok: true,
      data: { body: "I build payment dashboards at Paystack.\n\nI'd welcome a conversation." },
    });
    expect(used()).toBe(1);
    expect(letters).toEqual([]);
  });

  test("the AI gets the job and the resume's sections, not its header", async () => {
    await writeCoverLetterDraft("resume_1", DRAFT);
    const user = prompts[0].find((m) => m.role === "user")!.content;
    expect(user).toContain("Company: Flutterwave\nJob title: Senior Frontend Engineer");
    expect(user).toContain("<job_description>\nSenior Frontend Engineer. React, TypeScript, payments.\n</job_description>");
    expect(user).toContain("payment dashboards at Paystack");
    expect(user).not.toContain("ada@example.com");
  });

  test("an entry written in the editor (Lexical JSON) reaches the AI as text", async () => {
    // Converting Lexical JSON to HTML needs a DOM, which a server action doesn't
    // have: before shownAIResume this threw, and the action failed.
    resumes = [
      storedResume({
        sections: [{ sectionType: "WORK_EXPERIENCE", order: 1, enabled: true, title: "Experience", icon: "star" }],
        workExperiences: [
          {
            id: "w1",
            resumeId: "resume_1",
            order: 0,
            position: "Frontend Engineer",
            company: "Paystack",
            isCurrent: true,
            startDate: null,
            endDate: null,
            description: lexicalBullets(["Built the merchant dashboard in React.", "Cut checkout errors by 30%."]),
          },
        ],
      }),
    ];
    expect((await writeCoverLetterDraft("resume_1", DRAFT)).ok).toBe(true);
    const user = prompts[0].find((m) => m.role === "user")!.content;
    expect(user).toContain("Built the merchant dashboard in React.");
    expect(user).toContain("Cut checkout errors by 30%.");
    expect(user).not.toContain('"root"');
    expect(typeof document).toBe("undefined");
  });

  test("an empty draft gives the credit back", async () => {
    reply = JSON.stringify({ paragraphs: ["Dear Hiring Manager,", "Yours faithfully,"] });
    await expect(writeCoverLetterDraft("resume_1", DRAFT)).rejects.toThrow("The AI wrote an empty letter");
    expect(used()).toBe(0);
  });

  test("a reply that isn't JSON gives the credit back", async () => {
    reply = "Sorry, I can't help with that.";
    await expect(writeCoverLetterDraft("resume_1", DRAFT)).rejects.toThrow("Failed to parse AI response");
    expect(used()).toBe(0);
  });

  test("bad input is refused before any limit is counted or the AI is called", async () => {
    expect(await writeCoverLetterDraft("resume_1", { ...DRAFT, tone: "pirate" as never })).toEqual({
      ok: false,
      error: "Choose a tone.",
    });
    expect(await writeCoverLetterDraft("resume_1", { ...DRAFT, jobDescription: "  " })).toEqual({
      ok: false,
      error: "Paste the job description first.",
    });
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
    expect(tables.rateLimit).toEqual([]);
  });

  test("a resume with nothing in its shown sections is refused before any limit or credit", async () => {
    resumes = [storedResume({ summary: "<p></p>" })];
    expect(await writeCoverLetterDraft("resume_1", DRAFT)).toEqual({
      ok: false,
      error: "Add your experience, projects or skills to the resume first. The letter only uses what the resume shows.",
    });
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
    expect(tables.rateLimit).toEqual([]);
  });

  test("Free gets one letter a month, then the plan message", async () => {
    plan = "FREE";
    expect((await writeCoverLetterDraft("resume_1", DRAFT)).ok).toBe(true);
    expect(await writeCoverLetterDraft("resume_1", DRAFT)).toEqual({
      ok: false,
      error: "You've used all 1 AI Cover Letter credits for this month.",
      upgrade: true,
    });
    expect(prompts).toHaveLength(1);
  });

  test("another user's resume is not found, with no AI call and no credit", async () => {
    resumes = [storedResume({ userId: "user_2" })];
    await expect(writeCoverLetterDraft("resume_1", DRAFT)).rejects.toThrow("Resume not found");
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
  });

  test("the per-minute limit stops bursts", async () => {
    for (let i = 0; i < RATE_LIMITS.coverLetter.limit; i++) {
      expect((await writeCoverLetterDraft("resume_1", DRAFT)).ok).toBe(true);
    }
    const blocked = await writeCoverLetterDraft("resume_1", DRAFT);
    expect(blocked.ok).toBe(false);
    expect(prompts).toHaveLength(RATE_LIMITS.coverLetter.limit);
  });
});
