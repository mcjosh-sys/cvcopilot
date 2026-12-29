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
let jobs: Row[] = [];
let preps: Row[] = [];
let statements: { sql: string; values: unknown[] }[] = [];
let clock = Date.parse("2026-12-29T10:00:00.000Z");

const matches = (row: Row, where: Row) => Object.entries(where).every(([key, value]) => row[key] === value);
const pick = (row: Row, select?: Record<string, unknown>) =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };
const tick = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 3));

const PREP_COLUMNS = new Set(COLUMNS.InterviewPrep.map((c) => c.name));

/** Refuses a column Postgres doesn't have, as Prisma would. */
function checkPrepColumns(data: Row) {
  for (const key of Object.keys(data)) {
    if (!PREP_COLUMNS.has(key)) throw new Error(`Unknown argument \`${key}\` for InterviewPrep`);
  }
}

/** A prep as the select asks for it, with its resume joined in. */
function selectPrep(row: Row, select: Record<string, unknown>) {
  const out: Row = {};
  for (const key of Object.keys(select)) {
    if (key === "resume") {
      const resume = resumes.find((r) => r.id === row.resumeId);
      out.resume = resume ? { id: resume.id, title: resume.title, isDeleted: resume.isDeleted } : null;
    } else out[key] = structuredClone(row[key]);
  }
  return out;
}

const interviewPrep = {
  findUnique: async ({ where, select }: { where: Row; select: Record<string, unknown> }) => {
    const row = preps.find((r) => matches(r, where));
    return row ? selectPrep(row, select) : null;
  },
  upsert: async ({ where, create, update, select }: { where: Row; create: Row; update: Row; select: Record<string, unknown> }) => {
    checkPrepColumns(create);
    checkPrepColumns(update);
    const updatedAt = new Date((clock += 1000));
    let row = preps.find((r) => matches(r, where));
    if (row) Object.assign(row, structuredClone(update), { updatedAt });
    else {
      row = { id: `prep_${preps.length + 1}`, answers: {}, ...structuredClone(create), createdAt: updatedAt, updatedAt };
      preps.push(row);
    }
    return selectPrep(row, select);
  },
};

/**
 * The answer UPDATE, run the way Postgres runs it: one atomic step on the
 * row, after a random delay so parallel saves interleave. Its parameters, in
 * order: text, id (to remove), id, text (to set), job, user, id (to check).
 */
async function $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
  statements.push({ sql: strings.join("$"), values });
  await tick();
  const [text, , id, , job, user] = values as string[];
  const row = preps.find((r) => r.jobApplicationId === job && r.userId === user);
  if (!row || !(row.questions as Row[]).some((q) => q.id === id)) return 0;
  const answers = { ...(row.answers as Record<string, string>) };
  if (text === "") delete answers[id];
  else answers[id] = text;
  row.answers = answers;
  return 1;
}

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    subscription: { findUnique: async () => ({ plan }) },
    resume: {
      findUnique: async ({ where }: { where: Row; include?: unknown }) => {
        const row = resumes.find((r) => matches(r, where));
        return row ? structuredClone(row) : null;
      },
      findMany: async ({ where }: { where: Row }) =>
        resumes
          .filter((r) => matches(r, where))
          .sort((a, b) => (b.updatedAt as number) - (a.updatedAt as number))
          .map((r) => ({ id: r.id, title: r.title })),
    },
    jobApplication: {
      findFirst: async ({ where, select }: { where: Row; select?: Record<string, boolean> }) => {
        const row = jobs.find((r) => matches(r, where));
        return row ? pick(row, select) : null;
      },
    },
    interviewPrep,
    $executeRaw,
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

const { getInterviewPrep, writeInterviewPrep, saveInterviewAnswer } = await import(
  "@/features/interview-prep/actions/interview-prep.actions"
);
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const used = () => tables.usageRecord.find((r) => r.feature === "INTERVIEW_PREP")?.count ?? 0;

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
    summary: "",
    updatedAt: 2,
    ...Object.fromEntries(CHILD_LISTS.map((list) => [list, []])),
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
        // As the editor stores it: Lexical JSON, which needs a DOM to read.
        description: lexicalBullets(["Built the merchant dashboard in React.", "Cut checkout errors by 30%."]),
      },
    ],
    ...extra,
  };
}

const JOB = {
  id: "job_1",
  userId: "user_1",
  company: "Flutterwave",
  role: "Senior Frontend Engineer",
  jobDescription: "Senior Frontend Engineer. React, TypeScript, payments.",
  resumeId: "resume_1",
};

const REPLY = {
  questions: [
    { group: "role", question: "How have you built dashboards in React?", why: "Core skill.", evidence: ["E1.1"], star: { situation: "s", task: "t", action: "a", result: "r" } },
    { group: "behavioural", question: "Tell me about cutting errors.", why: "Impact.", evidence: ["E1.2", "E7.1"] },
    { group: "gap", question: "Have you used Kubernetes?", why: "The job lists it.", evidence: [], hint: "Name the gap plainly." },
  ],
};

/** A stored prep with one answered question. */
function storedPrep(extra: Row = {}): Row {
  return {
    id: "prep_1",
    userId: "user_1",
    jobApplicationId: "job_1",
    resumeId: "resume_1",
    questions: [
      { id: "OldQuestn1", group: "role", question: "Old question?", why: "", evidence: [], star: null, hint: "" },
      { id: "OldQuestn2", group: "role", question: "Another?", why: "", evidence: [], star: null, hint: "" },
    ],
    answers: { OldQuestn1: "My old answer" },
    writtenAt: new Date("2026-12-20T10:00:00.000Z"),
    ...extra,
  };
}

beforeEach(() => {
  userId = "user_1";
  plan = "PRO";
  reply = JSON.stringify(REPLY);
  prompts = [];
  resumes = [storedResume(), storedResume({ id: "resume_2", title: "Older CV", updatedAt: 1 })];
  jobs = [{ ...JOB }];
  preps = [];
  statements = [];
  resetTables();
});

describe("getInterviewPrep", () => {
  test("a job with no prep yet: the job, the resumes newest first, and the linked resume", async () => {
    expect(await getInterviewPrep("job_1")).toEqual({
      job: { id: "job_1", company: "Flutterwave", role: "Senior Frontend Engineer", hasJobDescription: true, resumeId: "resume_1" },
      resumes: [
        { id: "resume_1", title: "Frontend CV" },
        { id: "resume_2", title: "Older CV" },
      ],
      prep: null,
    });
  });

  test("a deleted linked resume counts as none, and a blank description as none", async () => {
    resumes[0].isDeleted = true;
    jobs[0].jobDescription = "  \n ";
    const details = await getInterviewPrep("job_1");
    expect(details.job).toMatchObject({ resumeId: null, hasJobDescription: false });
    expect(details.resumes).toEqual([{ id: "resume_2", title: "Older CV" }]);
  });

  test("a saved prep comes with its answers and resume; a deleted resume shows as none", async () => {
    preps = [storedPrep()];
    const { prep } = await getInterviewPrep("job_1");
    expect(prep).toMatchObject({
      resume: { id: "resume_1", title: "Frontend CV" },
      answers: { OldQuestn1: "My old answer" },
      writtenAt: new Date("2026-12-20T10:00:00.000Z"),
    });
    expect(prep!.questions.map((q) => q.id)).toEqual(["OldQuestn1", "OldQuestn2"]);
    resumes[0].isDeleted = true;
    expect((await getInterviewPrep("job_1")).prep!.resume).toBeNull();
  });

  test("a resume with no title is listed as the board lists it", async () => {
    resumes[1].title = null;
    expect((await getInterviewPrep("job_1")).resumes[1]).toEqual({ id: "resume_2", title: "Untitled resume" });
  });

  test("another user's job is not found", async () => {
    jobs[0].userId = "user_2";
    await expect(getInterviewPrep("job_1")).rejects.toThrow("Application not found");
  });
});

describe("writeInterviewPrep", () => {
  test("writes the questions, quoting the user's own bullets, and uses one credit", async () => {
    const result = await writeInterviewPrep("job_1", { resumeId: "resume_1" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { questions, answers, resume } = result.data;
    expect(resume).toEqual({ id: "resume_1", title: "Frontend CV" });
    expect(answers).toEqual({});
    expect(questions.map((q) => q.group)).toEqual(["role", "behavioural", "gap"]);
    // E7.1 doesn't exist, so only the real bullet is quoted.
    expect(questions[1].evidence).toEqual([
      { ref: "E1.2", source: "Frontend Engineer, Paystack", text: "Cut checkout errors by 30%." },
    ]);
    expect(questions[2].hint).toBe("Name the gap plainly.");
    expect(used()).toBe(1);
    expect(preps).toHaveLength(1);
    expect(preps[0]).toMatchObject({ userId: "user_1", jobApplicationId: "job_1", resumeId: "resume_1" });
  });

  test("the AI gets the job, its description and the numbered bullets, not the header", async () => {
    await writeInterviewPrep("job_1", { resumeId: "resume_1" });
    const user = prompts[0].find((m) => m.role === "user")!.content;
    expect(user).toContain("Company: Flutterwave\nJob title: Senior Frontend Engineer");
    expect(user).toContain("<job_description>\nSenior Frontend Engineer. React, TypeScript, payments.\n</job_description>");
    expect(user).toContain('"id": "E1.2"');
    expect(user).not.toContain("ada@example.com");
  });

  test("a rewrite replaces the questions and clears the answers", async () => {
    preps = [storedPrep()];
    const result = await writeInterviewPrep("job_1", { resumeId: "resume_2" });
    expect(result.ok).toBe(true);
    expect(preps).toHaveLength(1);
    expect(preps[0].answers).toEqual({});
    expect(preps[0].resumeId).toBe("resume_2");
    expect((preps[0].questions as Row[]).map((q) => q.question)).toEqual([
      "How have you built dashboards in React?",
      "Tell me about cutting errors.",
      "Have you used Kubernetes?",
    ]);
    // New ids, so a save meant for the old set can't land on a new question.
    for (const q of preps[0].questions as Row[]) expect(q.id).not.toMatch(/^OldQuestn/);
  });

  for (const [what, bad] of [
    ["a reply that isn't JSON", "Sorry, I can't help with that."],
    ["a reply with no usable questions", JSON.stringify({ questions: [{ group: "chat", question: "Hi" }] })],
  ] as const) {
    test(`${what} gives the credit back and keeps the earlier set and its answers`, async () => {
      preps = [storedPrep()];
      const before = structuredClone(preps[0]);
      reply = bad;
      await expect(writeInterviewPrep("job_1", { resumeId: "resume_1" })).rejects.toThrow(
        what.includes("JSON") ? "Failed to parse AI response" : "The AI wrote no usable questions",
      );
      expect(used()).toBe(0);
      expect(preps[0]).toEqual(before);
    });
  }

  const untouched = () => {
    expect(prompts).toHaveLength(0);
    expect(used()).toBe(0);
    expect(tables.rateLimit).toEqual([]);
  };

  test("another user's job is not found, before any limit", async () => {
    jobs[0].userId = "user_2";
    await expect(writeInterviewPrep("job_1", { resumeId: "resume_1" })).rejects.toThrow("Application not found");
    untouched();
  });

  test("another user's resume, a deleted one or no id is not found, before the description check and any limit", async () => {
    jobs[0].jobDescription = "";
    resumes[0].userId = "user_2";
    await expect(writeInterviewPrep("job_1", { resumeId: "resume_1" })).rejects.toThrow("Resume not found");
    resumes[0] = storedResume({ isDeleted: true });
    await expect(writeInterviewPrep("job_1", { resumeId: "resume_1" })).rejects.toThrow("Resume not found");
    await expect(writeInterviewPrep("job_1", { resumeId: "" })).rejects.toThrow("Resume not found");
    await expect(writeInterviewPrep("job_1", undefined as never)).rejects.toThrow("Resume not found");
    untouched();
  });

  test("a job without a description is refused before the resume's content and any limit", async () => {
    jobs[0].jobDescription = "   ";
    resumes[0] = storedResume({ workExperiences: [], sections: [] });
    expect(await writeInterviewPrep("job_1", { resumeId: "resume_1" })).toEqual({
      ok: false,
      error: "Add the job description to this job first. The questions are written from it.",
    });
    untouched();
  });

  test("a resume with nothing in its shown sections is refused before any limit", async () => {
    resumes[0] = storedResume({ workExperiences: [], sections: [] });
    expect(await writeInterviewPrep("job_1", { resumeId: "resume_1" })).toEqual({
      ok: false,
      error: "Add your experience, projects or skills to the resume first. The questions use what the resume shows.",
    });
    untouched();
  });

  test("Free gets one prep a month, then the plan message", async () => {
    plan = "FREE";
    expect((await writeInterviewPrep("job_1", { resumeId: "resume_1" })).ok).toBe(true);
    expect(await writeInterviewPrep("job_1", { resumeId: "resume_1" })).toEqual({
      ok: false,
      error: "You've used all 1 AI Interview Prep credits for this month.",
      upgrade: true,
    });
    expect(prompts).toHaveLength(1);
  });

  test("the per-minute limit stops bursts", async () => {
    for (let i = 0; i < RATE_LIMITS.interviewPrep.limit; i++) {
      expect((await writeInterviewPrep("job_1", { resumeId: "resume_1" })).ok).toBe(true);
    }
    expect((await writeInterviewPrep("job_1", { resumeId: "resume_1" })).ok).toBe(false);
    expect(prompts).toHaveLength(RATE_LIMITS.interviewPrep.limit);
  });
});

describe("saveInterviewAnswer", () => {
  beforeEach(() => {
    preps = [storedPrep()];
  });

  test("saves one answer in a single statement, with every value a parameter", async () => {
    expect(await saveInterviewAnswer("job_1", "OldQuestn2", "I'd start with the logs'); DROP TABLE x; --")).toEqual({
      ok: true,
      data: { saved: true },
    });
    expect(preps[0].answers).toEqual({ OldQuestn1: "My old answer", OldQuestn2: "I'd start with the logs'); DROP TABLE x; --" });
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).not.toContain("DROP TABLE");
    expect(statements[0].sql).toContain('jsonb_set("answers"');
    expect(statements[0].values).toEqual(expect.arrayContaining(["job_1", "user_1", "OldQuestn2"]));
  });

  test("blank text removes the answer", async () => {
    await saveInterviewAnswer("job_1", "OldQuestn1", "  ");
    expect(preps[0].answers).toEqual({});
  });

  test("parallel saves of different questions are all kept", async () => {
    const questions = Array.from({ length: 20 }, (_, i) => ({
      id: `Question${String(i).padStart(2, "0")}`,
      group: "role",
      question: `Q${i}?`,
      why: "",
      evidence: [],
      star: null,
      hint: "",
    }));
    preps = [storedPrep({ questions, answers: {} })];
    const results = await Promise.all(questions.map((q) => saveInterviewAnswer("job_1", q.id, `Answer to ${q.id}`)));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(Object.keys(preps[0].answers as Row)).toHaveLength(20);
    // One statement each: nothing read first and written back.
    expect(statements).toHaveLength(20);
  });

  test("a question from an earlier set, or on someone else's job, changes nothing and says to reload", async () => {
    const stale = {
      ok: false as const,
      error: "This question isn't in your current set any more. New questions may have been written in another tab: reload the page to see them.",
    };
    expect(await saveInterviewAnswer("job_1", "GoneQuest1", "x")).toEqual(stale);
    userId = "user_2";
    expect(await saveInterviewAnswer("job_1", "OldQuestn2", "x")).toEqual(stale);
    expect(preps[0].answers).toEqual({ OldQuestn1: "My old answer" });
  });

  test("a malformed id or job never reaches the database; a long answer is a message", async () => {
    await expect(saveInterviewAnswer("job_1", "x' OR 1=1", "x")).rejects.toThrow("Question not found");
    await expect(saveInterviewAnswer("", "OldQuestn2", "x")).rejects.toThrow("Question not found");
    expect(await saveInterviewAnswer("job_1", "OldQuestn2", "x".repeat(2_001))).toEqual({
      ok: false,
      error: "Keep your answer under 2,000 characters.",
    });
    expect(statements).toHaveLength(0);
  });
});
