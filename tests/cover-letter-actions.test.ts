import { beforeEach, describe, expect, mock, test } from "bun:test";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import type { PromptMessages } from "@/features/ai/prompts";
import { COLUMNS } from "./fake-resume-db";
import { fakeLimitModels, resetTables, tables } from "./fake-limit-tables";
import { lexicalBullets } from "./lexical-fixture";

type Row = Record<string, unknown>;
type Select = Record<string, unknown>;

let userId = "user_1";
let plan = "PRO";
let reply = "";
let prompts: PromptMessages[] = [];
let resumes: Row[] = [];
let letters: Row[] = [];
let applications: Row[] = [];
let failJobUpdate = false;
let clock = Date.parse("2026-12-28T10:00:00.000Z");

const tick = () => new Date((clock += 1000));
const matches = (row: Row, where: Row) => Object.entries(where).every(([key, value]) => row[key] === value);
const pick = (row: Row, select?: Select) =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };

const LETTER_COLUMNS = new Set(COLUMNS.CoverLetter.map((c) => c.name));
const JOB_COLUMNS = new Set(COLUMNS.JobApplication.map((c) => c.name));

/** Postgres refuses columns a table doesn't have, as Prisma does. */
function checkColumns(model: string, columns: Set<string>, data: Row) {
  for (const key of Object.keys(data)) {
    if (!columns.has(key)) throw new Error(`Unknown argument \`${key}\` for ${model}`);
  }
}

/**
 * Prisma's queries are lazy: they run when awaited, or inside $transaction.
 * The fake keeps that, so an action can build a query and hand it to a
 * transaction without it running first.
 */
function lazy<T>(run: () => T): PromiseLike<Awaited<T>> {
  let started: Promise<Awaited<T>> | null = null;
  return {
    then(onFulfilled, onRejected) {
      started ??= Promise.resolve().then(run) as Promise<Awaited<T>>;
      return started.then(onFulfilled, onRejected);
    },
  };
}

const coverLetter = {
  upsert: ({ where, create, update, select }: { where: Row; create: Row; update: Row; select?: Select }) =>
    lazy(() => {
      checkColumns("CoverLetter", LETTER_COLUMNS, create);
      checkColumns("CoverLetter", LETTER_COLUMNS, update);
      const updatedAt = tick();
      let row = letters.find((r) => matches(r, where));
      if (row) Object.assign(row, update, { updatedAt });
      else {
        row = { id: `letter_${letters.length + 1}`, recipient: "", body: "", ...create, createdAt: updatedAt, updatedAt };
        letters.push(row);
      }
      return pick(row, select);
    }),
};

const resume = {
  findUnique: ({ where, select }: { where: Row; select?: Select; include?: unknown }) =>
    lazy(() => {
      const row = resumes.find((r) => matches(r, where));
      return row ? pick(row, select) : null;
    }),
};

/** A job as a select asks for it, with its letter joined in when asked. */
function jobOut(row: Row, select?: Select): Row {
  const out = pick(row, select);
  if (select?.coverLetter) {
    const letter = letters.find((l) => l.jobApplicationId === row.id);
    out.coverLetter = letter ? pick(letter, (select.coverLetter as { select: Select }).select) : null;
  }
  return out;
}

const jobApplication = {
  findFirst: ({ where, select }: { where: Row; select?: Select }) =>
    lazy(() => {
      const row = applications.find((r) => matches(r, where));
      return row ? jobOut(row, select) : null;
    }),
  findMany: ({ where, select, take }: { where: Row; select?: Select; take?: number }) =>
    lazy(() =>
      applications
        .filter((r) => matches(r, where))
        .sort(
          (a, b) =>
            (b.updatedAt as Date).getTime() - (a.updatedAt as Date).getTime() ||
            String(a.id).localeCompare(String(b.id)),
        )
        .slice(0, take)
        .map((row) => jobOut(row, select)),
    ),
  create: ({ data, select }: { data: Row; select?: Select }) =>
    lazy(() => {
      checkColumns("JobApplication", JOB_COLUMNS, data);
      const now = tick();
      const row = { id: `job_${applications.length + 1}`, status: "SAVED", jobDescription: "", ...data, createdAt: now, updatedAt: now };
      applications.push(row);
      return pick(row, select);
    }),
  update: ({ where, data, select }: { where: Row; data: Row; select?: Select }) =>
    lazy(() => {
      checkColumns("JobApplication", JOB_COLUMNS, data);
      const row = applications.find((r) => matches(r, where));
      if (!row || failJobUpdate) throw new Error("Record to update not found.");
      Object.assign(row, data, { updatedAt: tick() });
      return pick(row, select);
    }),
};

/** All or nothing, as a database transaction is. */
async function $transaction(queries: PromiseLike<unknown>[]) {
  const saved = structuredClone({ letters, applications });
  try {
    const results = [];
    for (const query of queries) results.push(await query);
    return results;
  } catch (error) {
    ({ letters, applications } = saved);
    throw error;
  }
}

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    subscription: { findUnique: async () => ({ plan }) },
    resume,
    coverLetter,
    jobApplication,
    $transaction,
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

const { getCoverLetterView, startCoverLetter, saveCoverLetter, writeCoverLetterDraft } = await import(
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

/** A job on the board, using resume_1 unless told otherwise. */
function job(id: string, extra: Row = {}): Row {
  return {
    id,
    userId: "user_1",
    resumeId: "resume_1",
    company: "Flutterwave",
    role: "Senior Frontend Engineer",
    jobDescription: "",
    status: "SAVED",
    updatedAt: tick(),
    ...extra,
  };
}

const LETTER = { company: "Flutterwave", role: "Senior Frontend Engineer" };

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
  applications = [job("job_1")];
  failJobUpdate = false;
  resetTables();
});

describe("getCoverLetterView", () => {
  test("a resume no job uses has no jobs and no letter", async () => {
    applications = [];
    expect(await getCoverLetterView("resume_1")).toEqual({ jobs: [], letter: null });
  });

  test("lists the jobs using the resume, newest first, and says which have a letter", async () => {
    applications = [
      job("job_old", { company: "Paystack", role: "Engineer" }),
      job("job_other_resume", { resumeId: "resume_2" }),
      job("job_other_user", { userId: "user_2" }),
      job("job_new", { company: "Kuda", role: "Lead" }),
    ];
    letters = [
      { jobApplicationId: "job_old", userId: "user_1", recipient: "", body: "Written.", updatedAt: tick() },
      { jobApplicationId: "job_new", userId: "user_1", recipient: "Ms Bello", body: "  ", updatedAt: tick() },
    ];
    const { jobs } = await getCoverLetterView("resume_1");
    expect(jobs).toEqual([
      { id: "job_new", company: "Kuda", role: "Lead", hasLetter: false },
      { id: "job_old", company: "Paystack", role: "Engineer", hasLetter: true },
    ]);
  });

  test("shows the job asked for: an empty letter when it has none, with the job's description", async () => {
    applications = [job("job_1", { company: "Paystack", role: "Engineer", jobDescription: "The job's description" })];
    expect((await getCoverLetterView("resume_1", "job_1")).letter).toEqual({
      jobId: "job_1",
      company: "Paystack",
      role: "Engineer",
      recipient: "",
      body: "",
      updatedAt: null,
      jobDescription: "The job's description",
    });
  });

  test("a saved letter comes back with the job's company and role, and the resume's description when the job has none", async () => {
    const updatedAt = tick();
    letters = [{ jobApplicationId: "job_1", userId: "user_1", recipient: "Ms Bello", body: "Hello.", updatedAt }];
    expect((await getCoverLetterView("resume_1", "job_1")).letter).toEqual({
      jobId: "job_1",
      company: "Flutterwave",
      role: "Senior Frontend Engineer",
      recipient: "Ms Bello",
      body: "Hello.",
      updatedAt,
      jobDescription: "The resume's own job description",
    });
  });

  test("without a job asked for, or one that doesn't use this resume, it shows the newest job with a letter", async () => {
    applications = [job("job_written"), job("job_newest"), job("job_elsewhere", { resumeId: "resume_2" })];
    letters = [{ jobApplicationId: "job_written", userId: "user_1", recipient: "", body: "Written.", updatedAt: tick() }];
    expect((await getCoverLetterView("resume_1")).letter?.jobId).toBe("job_written");
    expect((await getCoverLetterView("resume_1", "job_elsewhere")).letter?.jobId).toBe("job_written");
    expect((await getCoverLetterView("resume_1", "job_newest")).letter?.jobId).toBe("job_newest");
  });

  test("with no letter written yet, it shows the newest job", async () => {
    applications = [job("job_a"), job("job_b")];
    expect((await getCoverLetterView("resume_1")).letter?.jobId).toBe("job_b");
  });

  test("another user's resume, or a deleted one, is not found", async () => {
    resumes = [storedResume({ userId: "user_2" })];
    await expect(getCoverLetterView("resume_1")).rejects.toThrow("Resume not found");
    resumes = [storedResume({ isDeleted: true })];
    await expect(getCoverLetterView("resume_1")).rejects.toThrow("Resume not found");
  });
});

describe("startCoverLetter", () => {
  test("adds a Saved job for the company and role, using the resume and its job description", async () => {
    applications = [];
    const result = await startCoverLetter("resume_1", { company: " Kuda ", role: "Lead Engineer" });
    expect(result).toEqual({ ok: true, data: { jobId: "job_1" } });
    expect(applications).toHaveLength(1);
    expect(applications[0]).toMatchObject({
      userId: "user_1",
      resumeId: "resume_1",
      company: "Kuda",
      role: "Lead Engineer",
      status: "SAVED",
      jobDescription: "The resume's own job description",
    });
    // The letter itself waits for the first save.
    expect(letters).toEqual([]);
  });

  test("a missing company or role comes back as a message, before any limit, and nothing is added", async () => {
    applications = [];
    expect(await startCoverLetter("resume_1", { company: "  ", role: "Lead" })).toEqual({
      ok: false,
      error: "Add the company name.",
    });
    expect(await startCoverLetter("resume_1", { company: "Kuda", role: "" })).toEqual({
      ok: false,
      error: "Add the job title.",
    });
    expect(applications).toEqual([]);
    expect(tables.rateLimit).toEqual([]);
  });

  test("another user's resume, or a deleted one, is not found, and nothing is added", async () => {
    applications = [];
    resumes = [storedResume({ userId: "user_2" })];
    await expect(startCoverLetter("resume_1", LETTER)).rejects.toThrow("Resume not found");
    resumes = [storedResume({ isDeleted: true })];
    await expect(startCoverLetter("resume_1", LETTER)).rejects.toThrow("Resume not found");
    expect(applications).toEqual([]);
  });

  test("counts toward the board's per-minute limit", async () => {
    applications = [];
    for (let i = 0; i < RATE_LIMITS.applications.limit; i++) {
      expect((await startCoverLetter("resume_1", LETTER)).ok).toBe(true);
    }
    expect((await startCoverLetter("resume_1", LETTER)).ok).toBe(false);
    expect(applications).toHaveLength(RATE_LIMITS.applications.limit);
  });
});

describe("saveCoverLetter", () => {
  test("the first save creates the job's letter and later saves update the same one", async () => {
    const first = await saveCoverLetter("job_1", { ...LETTER, body: "One.\r\n\r\n\r\nTwo." });
    expect(first.ok).toBe(true);
    const second = await saveCoverLetter("job_1", { ...LETTER, recipient: "Ms Bello", body: "One." });
    expect(second.ok).toBe(true);
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({ userId: "user_1", jobApplicationId: "job_1", recipient: "Ms Bello", body: "One." });
  });

  test("an unchanged company and role leave the job alone", async () => {
    const before = applications[0].updatedAt;
    await saveCoverLetter("job_1", { ...LETTER, body: "Hello." });
    expect(applications[0].updatedAt).toBe(before);
  });

  test("a new company or role is saved on the job, with the letter", async () => {
    const result = await saveCoverLetter("job_1", { company: "Kuda", role: "Lead", body: "Hello." });
    expect(result.ok).toBe(true);
    expect(applications[0]).toMatchObject({ company: "Kuda", role: "Lead" });
    expect(letters[0]).toMatchObject({ jobApplicationId: "job_1", body: "Hello." });
  });

  test("if the job can't be saved, the letter isn't either", async () => {
    failJobUpdate = true;
    await expect(saveCoverLetter("job_1", { company: "Kuda", role: "Lead", body: "Hello." })).rejects.toThrow(
      "Record to update not found.",
    );
    expect(letters).toEqual([]);
    expect(applications[0]).toMatchObject({ company: "Flutterwave" });
  });

  test("an empty company or role comes back as a message, and nothing is stored", async () => {
    expect(await saveCoverLetter("job_1", { company: "", role: "Lead", body: "Hello." })).toEqual({
      ok: false,
      error: "Add the company name.",
    });
    expect(await saveCoverLetter("job_1", { company: "Kuda", role: " ", body: "Hello." })).toEqual({
      ok: false,
      error: "Add the job title.",
    });
    expect(letters).toEqual([]);
    expect(applications[0]).toMatchObject(LETTER);
  });

  test("paragraphs are made regular on save", async () => {
    await saveCoverLetter("job_1", { ...LETTER, body: "One.\r\n\r\n\r\nTwo.\n" });
    expect(letters[0].body).toBe("One.\n\nTwo.");
  });

  test("a letter over the cap comes back as a message, and nothing is stored", async () => {
    expect(await saveCoverLetter("job_1", { ...LETTER, body: "z".repeat(6_001) })).toEqual({
      ok: false,
      error: "Keep the letter under 6,000 characters.",
    });
    expect(letters).toEqual([]);
  });

  test("another user's job is not found, and nothing is stored", async () => {
    applications = [job("job_1", { userId: "user_2" })];
    await expect(saveCoverLetter("job_1", { ...LETTER, body: "Hi" })).rejects.toThrow("Job not found");
    expect(letters).toEqual([]);
  });
});

describe("writeCoverLetterDraft", () => {
  test("returns the cleaned draft, uses one credit and saves nothing", async () => {
    expect(await writeCoverLetterDraft("job_1", DRAFT)).toEqual({
      ok: true,
      data: { body: "I build payment dashboards at Paystack.\n\nI'd welcome a conversation." },
    });
    expect(used()).toBe(1);
    expect(letters).toEqual([]);
  });

  test("the AI gets the job and the sections of the job's resume, not its header", async () => {
    await writeCoverLetterDraft("job_1", DRAFT);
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
    expect((await writeCoverLetterDraft("job_1", DRAFT)).ok).toBe(true);
    const user = prompts[0].find((m) => m.role === "user")!.content;
    expect(user).toContain("Built the merchant dashboard in React.");
    expect(user).toContain("Cut checkout errors by 30%.");
    expect(user).not.toContain('"root"');
    expect(typeof document).toBe("undefined");
  });

  test("an empty draft gives the credit back", async () => {
    reply = JSON.stringify({ paragraphs: ["Dear Hiring Manager,", "Yours faithfully,"] });
    await expect(writeCoverLetterDraft("job_1", DRAFT)).rejects.toThrow("The AI wrote an empty letter");
    expect(used()).toBe(0);
  });

  test("a reply that isn't JSON gives the credit back", async () => {
    reply = "Sorry, I can't help with that.";
    await expect(writeCoverLetterDraft("job_1", DRAFT)).rejects.toThrow("Failed to parse AI response");
    expect(used()).toBe(0);
  });

  test("bad input is refused before any limit is counted or the AI is called", async () => {
    expect(await writeCoverLetterDraft("job_1", { ...DRAFT, tone: "pirate" as never })).toEqual({
      ok: false,
      error: "Choose a tone.",
    });
    expect(await writeCoverLetterDraft("job_1", { ...DRAFT, jobDescription: "  " })).toEqual({
      ok: false,
      error: "Paste the job description first.",
    });
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
    expect(tables.rateLimit).toEqual([]);
  });

  test("a resume with nothing in its shown sections is refused before any limit or credit", async () => {
    resumes = [storedResume({ summary: "<p></p>" })];
    expect(await writeCoverLetterDraft("job_1", DRAFT)).toEqual({
      ok: false,
      error: "Add your experience, projects or skills to the resume first. The letter only uses what the resume shows.",
    });
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
    expect(tables.rateLimit).toEqual([]);
  });

  test("Free gets one letter a month, then the plan message", async () => {
    plan = "FREE";
    expect((await writeCoverLetterDraft("job_1", DRAFT)).ok).toBe(true);
    expect(await writeCoverLetterDraft("job_1", DRAFT)).toEqual({
      ok: false,
      error: "You've used all 1 AI Cover Letter credits for this month.",
      upgrade: true,
    });
    expect(prompts).toHaveLength(1);
  });

  test("another user's job is not found, with no AI call and no credit", async () => {
    applications = [job("job_1", { userId: "user_2" })];
    await expect(writeCoverLetterDraft("job_1", DRAFT)).rejects.toThrow("Job not found");
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
  });

  test("a job with no resume, or whose resume is deleted or someone else's, has no resume to write from", async () => {
    for (const setup of [
      () => (applications = [job("job_1", { resumeId: null })]),
      () => (resumes = [storedResume({ isDeleted: true })]),
      () => (resumes = [storedResume({ userId: "user_2" })]),
    ]) {
      applications = [job("job_1")];
      resumes = [storedResume()];
      setup();
      await expect(writeCoverLetterDraft("job_1", DRAFT)).rejects.toThrow("Resume not found");
    }
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
  });

  test("the per-minute limit stops bursts", async () => {
    for (let i = 0; i < RATE_LIMITS.coverLetter.limit; i++) {
      expect((await writeCoverLetterDraft("job_1", DRAFT)).ok).toBe(true);
    }
    const blocked = await writeCoverLetterDraft("job_1", DRAFT);
    expect(blocked.ok).toBe(false);
    expect(prompts).toHaveLength(RATE_LIMITS.coverLetter.limit);
  });
});
