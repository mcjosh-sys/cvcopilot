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
/**
 * Equality, `{ not }`, and the job filter the Cover letters page uses: an OR
 * of `coverLetter: { is: null }` and `coverLetter: { is: { body } }`.
 */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === "OR") {
      const letter = letters.find((l) => l.jobApplicationId === row.id) ?? null;
      return (value as { coverLetter: { is: Row | null } }[]).some(({ coverLetter: { is } }) =>
        is === null ? letter === null : letter !== null && matches(letter, is),
      );
    }
    if (value && typeof value === "object" && !(value instanceof Date) && "not" in value) {
      return row[key] !== (value as { not: unknown }).not;
    }
    return row[key] === value;
  });
}
/** The fields a select asks for, following nested selects into lists and joined rows. */
function pick(row: Row, select?: Select): Row {
  if (!select) return { ...row };
  return Object.fromEntries(
    Object.entries(select).map(([key, value]) => {
      const nested = value && typeof value === "object" ? (value as { select?: Select }).select : undefined;
      const field = row[key];
      if (!nested) return [key, field];
      return [key, Array.isArray(field) ? field.map((item) => pick(item as Row, nested)) : field && pick(field as Row, nested)];
    }),
  );
}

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
  // Only the Cover letters page's list: newest edit first, with the job and its resume.
  findMany: ({ where, select, take }: { where: Row; select: Select; take?: number }) =>
    lazy(() =>
      letters
        .filter((l) => matches(l, where))
        .sort(
          (a, b) =>
            (b.updatedAt as Date).getTime() - (a.updatedAt as Date).getTime() ||
            String(a.id).localeCompare(String(b.id)),
        )
        .slice(0, take)
        .map((l) => {
          const out = pick(l, { ...select, jobApplication: undefined });
          const jobSelect = (select.jobApplication as { select: Select }).select;
          const row = applications.find((a) => a.id === l.jobApplicationId)!;
          out.jobApplication = jobOut(row, jobSelect);
          return out;
        }),
    ),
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
  findFirst: ({ where, select }: { where: Row; select?: Select }) =>
    lazy(() => {
      const row = resumes.find((r) => matches(r, where));
      return row ? pick(row, select) : null;
    }),
  // Only the letter page's list: newest edit first.
  findMany: ({ where, select }: { where: Row; select?: Select }) =>
    lazy(() =>
      resumes
        .filter((r) => matches(r, where))
        .sort(
          (a, b) =>
            (b.updatedAt as Date).getTime() - (a.updatedAt as Date).getTime() ||
            String(a.id).localeCompare(String(b.id)),
        )
        .map((row) => pick(row, select)),
    ),
};

/** A job as a select asks for it, with its letter and resume joined in when asked. */
function jobOut(row: Row, select?: Select): Row {
  const out = pick(row, select);
  if (select?.coverLetter) {
    const letter = letters.find((l) => l.jobApplicationId === row.id);
    out.coverLetter = letter ? pick(letter, (select.coverLetter as { select: Select }).select) : null;
  }
  if (select?.resume) {
    const linked = resumes.find((r) => r.id === row.resumeId);
    out.resume = linked ? pick(linked, (select.resume as { select: Select }).select) : null;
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

const { getCoverLetter, getCoverLettersPage, setLetterResume, startCoverLetter, saveCoverLetter, writeCoverLetterDraft } = await import(
  "@/features/cover-letter/actions/cover-letter.actions"
);
const { parseResumeToTemplateResume } = await import("@/features/editor/helpers/resume-helpers");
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
    colorHex: "#1d4ed8",
    firstName: "Ada",
    lastName: "Okafor",
    email: "ada@example.com",
    phone: null,
    city: "Lagos",
    country: "Nigeria",
    jobTitle: ["Frontend Engineer"],
    summary: "<p>Frontend engineer building payment dashboards at Paystack.</p>",
    jobDescription: "The resume's own job description",
    updatedAt: new Date("2026-12-20T10:00:00Z"),
    ...Object.fromEntries(CHILD_LISTS.map((list) => [list, []])),
    links: [{ id: "link_1", resumeId: "resume_1", name: "GitHub", url: "github.com/ada" }],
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

/** Resume_1's look, as the letter page gets it: the header only. */
const LOOK = {
  id: "resume_1",
  title: "Frontend CV",
  template: "aurora",
  colorHex: "#1d4ed8",
  header: {
    firstName: "Ada",
    lastName: "Okafor",
    jobTitle: ["Frontend Engineer"],
    email: "ada@example.com",
    phone: "",
    city: "Lagos",
    country: "Nigeria",
    links: [{ name: "GitHub", url: "github.com/ada" }],
  },
};

describe("getCoverLetter", () => {
  test("a job with no letter: an empty one, the job's description, and the resume's look", async () => {
    applications = [job("job_1", { company: "Paystack", role: "Engineer", jobDescription: "The job's description" })];
    expect(await getCoverLetter("job_1")).toEqual({
      jobId: "job_1",
      company: "Paystack",
      role: "Engineer",
      recipient: "",
      body: "",
      jobDescription: "The job's description",
      resume: LOOK,
      resumes: [{ id: "resume_1", title: "Frontend CV" }],
    });
  });

  test("a saved letter, with the resume's description when the job has none", async () => {
    letters = [{ jobApplicationId: "job_1", userId: "user_1", recipient: "Ms Bello", body: "Hello.", updatedAt: tick() }];
    const details = await getCoverLetter("job_1");
    expect(details).toMatchObject({ recipient: "Ms Bello", body: "Hello.", jobDescription: "The resume's own job description" });
  });

  test("the header is the one the PDF prints", async () => {
    const { firstName, lastName, jobTitle, email, phone, city, country, links } = parseResumeToTemplateResume(
      resumes[0] as never,
    );
    expect((await getCoverLetter("job_1")).resume?.header).toEqual({ firstName, lastName, jobTitle, email, phone, city, country, links });
  });

  test("lists the user's live resumes, most recently edited first", async () => {
    resumes = [
      storedResume(),
      storedResume({ id: "resume_new", title: "", updatedAt: new Date("2026-12-27T10:00:00Z") }),
      storedResume({ id: "resume_deleted", isDeleted: true, updatedAt: new Date("2026-12-28T10:00:00Z") }),
      storedResume({ id: "resume_theirs", userId: "user_2", updatedAt: new Date("2026-12-28T10:00:00Z") }),
    ];
    expect((await getCoverLetter("job_1")).resumes).toEqual([
      { id: "resume_new", title: "Untitled resume" },
      { id: "resume_1", title: "Frontend CV" },
    ]);
  });

  test("a job whose resume was deleted, or that has none, has no look", async () => {
    resumes = [storedResume({ isDeleted: true })];
    expect((await getCoverLetter("job_1")).resume).toBeNull();
    applications = [job("job_1", { resumeId: null })];
    expect((await getCoverLetter("job_1")).resume).toBeNull();
  });

  test("another user's job, or a missing one, is not found", async () => {
    applications = [job("job_1", { userId: "user_2" })];
    await expect(getCoverLetter("job_1")).rejects.toThrow("Job not found");
    await expect(getCoverLetter("job_missing")).rejects.toThrow("Job not found");
  });
});

describe("getCoverLettersPage", () => {
  const letter = (jobApplicationId: string, body: string, extra: Row = {}): Row => ({
    id: `letter_${jobApplicationId}`,
    jobApplicationId,
    userId: "user_1",
    recipient: "",
    body,
    updatedAt: tick(),
    ...extra,
  });

  test("lists letters with words in them, newest edit first, with the job and its resume", async () => {
    resumes = [storedResume(), storedResume({ id: "resume_gone", isDeleted: true })];
    applications = [
      job("job_old", { company: "Paystack", role: "Engineer", status: "APPLIED" }),
      job("job_new", { company: "Kuda", role: "Lead", resumeId: "resume_gone" }),
      job("job_cleared"),
      job("job_theirs", { userId: "user_2" }),
    ];
    letters = [
      letter("job_old", "One two three."),
      letter("job_cleared", ""),
      letter("job_theirs", "Not mine.", { userId: "user_2" }),
      letter("job_new", "Four five."),
    ];
    const { letters: rows } = await getCoverLettersPage();
    expect(rows).toEqual([
      { jobId: "job_new", company: "Kuda", role: "Lead", status: "SAVED", resumeTitle: null, words: 2, updatedAt: letters[3].updatedAt as Date },
      { jobId: "job_old", company: "Paystack", role: "Engineer", status: "APPLIED", resumeTitle: "Frontend CV", words: 3, updatedAt: letters[0].updatedAt as Date },
    ]);
    // No letter bodies go to the page.
    expect(JSON.stringify(rows)).not.toContain("One two three");
  });

  test("a new letter can be for a job with no letter, or an emptied one, but not a written one", async () => {
    applications = [job("job_written"), job("job_none"), job("job_cleared"), job("job_theirs", { userId: "user_2" })];
    letters = [letter("job_written", "Written."), letter("job_cleared", "")];
    const { jobsWithoutLetter } = await getCoverLettersPage();
    expect(jobsWithoutLetter).toEqual([
      { id: "job_cleared", company: "Flutterwave", role: "Senior Frontend Engineer" },
      { id: "job_none", company: "Flutterwave", role: "Senior Frontend Engineer" },
    ]);
  });

  test("the resumes for a new job are the user's live ones, newest edit first", async () => {
    resumes = [
      storedResume(),
      storedResume({ id: "resume_new", title: "Backend CV", updatedAt: new Date("2026-12-27T10:00:00Z") }),
      storedResume({ id: "resume_deleted", isDeleted: true }),
    ];
    expect((await getCoverLettersPage()).resumes).toEqual([
      { id: "resume_new", title: "Backend CV" },
      { id: "resume_1", title: "Frontend CV" },
    ]);
  });

  test("with nothing written, there are no letters", async () => {
    expect((await getCoverLettersPage()).letters).toEqual([]);
  });
});

describe("setLetterResume", () => {
  test("sets the job's resume and returns its look", async () => {
    resumes = [storedResume({ id: "resume_old" }), storedResume()];
    applications = [job("job_1", { resumeId: "resume_old" })];
    expect(await setLetterResume("job_1", "resume_1")).toEqual({ ok: true, data: LOOK });
    expect(applications[0].resumeId).toBe("resume_1");
  });

  test("a deleted resume or someone else's is refused, and the job keeps its own", async () => {
    resumes = [storedResume(), storedResume({ id: "resume_deleted", isDeleted: true }), storedResume({ id: "resume_theirs", userId: "user_2" })];
    for (const id of ["resume_deleted", "resume_theirs"]) {
      expect(await setLetterResume("job_1", id)).toEqual({
        ok: false,
        error: "That resume isn't available any more. Choose another one.",
      });
    }
    expect(applications[0].resumeId).toBe("resume_1");
  });

  test("someone else's job is not found", async () => {
    applications = [job("job_1", { userId: "user_2" })];
    await expect(setLetterResume("job_1", "resume_1")).rejects.toThrow("Job not found");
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
