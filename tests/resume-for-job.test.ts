import { beforeEach, describe, expect, mock, test } from "bun:test";
import { UpgradeRequiredError } from "@/lib/errors";
import { fakeResumeDb, type FakeResumeDb } from "./fake-resume-db";
import { fakeLimitModels, resetTables } from "./fake-limit-tables";

type Row = Record<string, unknown>;

let db: FakeResumeDb = fakeResumeDb();
let userId = "user_1";
let applications: Row[] = [];
let atResumeLimit = false;

const matches = (row: Row, where: Row) => Object.entries(where).every(([key, value]) => row[key] === value);
const pick = (row: Row, select: Record<string, boolean>) =>
  Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));

/** The job_applications calls these actions make. */
const jobApplication = {
  findFirst: async ({
    where,
    select,
    orderBy,
  }: {
    where: Row;
    select: Record<string, boolean>;
    orderBy?: { updatedAt: "desc" };
  }) => {
    const rows = applications.filter((row) => matches(row, where));
    if (orderBy) rows.sort((a, b) => (b.updatedAt as Date).getTime() - (a.updatedAt as Date).getTime());
    return rows[0] ? pick(rows[0], select) : null;
  },
  updateMany: async ({ where, data }: { where: Row; data: Row }) => {
    const rows = applications.filter((row) => matches(row, where));
    for (const row of rows) Object.assign(row, data);
    return { count: rows.length };
  },
};

/** The resume fake, with job applications next to it, in and out of transactions. */
const prisma = new Proxy(
  {},
  {
    get: (_, key) => {
      if (key === "jobApplication") return jobApplication;
      if (key in fakeLimitModels) return fakeLimitModels[key as keyof typeof fakeLimitModels];
      if (key === "$transaction") {
        return <T>(run: (tx: unknown) => Promise<T>) =>
          db.prisma.$transaction((tx) => run({ ...tx, jobApplication }));
      }
      return (db.prisma as Record<PropertyKey, unknown>)[key];
    },
  },
);

mock.module("@/lib/db", () => ({ prisma }));
mock.module("@/server/action", () => ({ getUserId: async () => userId }));
mock.module("@/server/images", () => ({ uploadPhoto: async () => "", deletePhoto: async () => {} }));
mock.module("@/lib/subscription", () => ({
  getUserPlan: async () => (atResumeLimit ? "FREE" : "PRO"),
  checkResumeLimit: async () => {
    if (atResumeLimit) {
      throw new UpgradeRequiredError("You've reached your 2-resume limit on the Free plan.", {
        feature: "resumes",
        requiredPlan: "PRO",
        usage: { used: 2, limit: 2 },
      });
    }
  },
}));

const { makeResumeForApplication, getResumeJob } = await import(
  "@/features/applications/actions/applications.actions"
);
const { cloneResume } = await import("@/features/resume/actions/resume.actions");
const { resumeTitleFor } = await import("@/features/applications/application-fields");
const { scoreResume } = await import("@/features/resume/helpers/score-resume");
const { CHILD_LISTS } = await import("@/features/resume/helpers/child-rows");

const JOB_DESCRIPTION =
  "Frontend Engineer. You will build React and TypeScript interfaces, write tests, and work with designers on accessible UI.";

function application(extra: Row = {}): Row {
  return {
    id: "app_1",
    userId: "user_1",
    role: "Frontend Engineer",
    company: "Paystack",
    jobDescription: JOB_DESCRIPTION,
    resumeId: null,
    updatedAt: new Date("2026-12-20T10:00:00.000Z"),
    ...extra,
  };
}

/** resume_1: a stored resume with a skill and a custom section that points at its field. */
function seedResume() {
  Object.assign(db.resume, {
    title: "Frontend CV",
    template: "aurora",
    firstName: "Ada",
    lastName: "Okafor",
    jobTitle: ["Frontend Engineer"],
    summary: "<p>Frontend engineer building React products.</p>",
    jobDescription: "An older job description",
    // Stale on purpose: a copy with another job description is scored again.
    atsScore: 1,
  });
  db.store("skills", [{ id: "skill_1", name: "React", order: 0 }]);
  db.store("otherFields", [{ id: "field_1", title: "Food bank", order: 0 }]);
  db.store("sections", [
    { id: "section_1", sectionType: "OTHER_FIELD", order: 0, title: "Volunteering", otherFieldId: "field_1" },
  ]);
}

beforeEach(() => {
  db = fakeResumeDb();
  seedResume();
  userId = "user_1";
  applications = [application()];
  atResumeLimit = false;
  resetTables();
});

const copyOf = (result: Awaited<ReturnType<typeof makeResumeForApplication>>) => {
  if (!result.ok) throw new Error(`Expected a copy, got: ${result.error}`);
  return db.created.find((row) => row.id === result.data.id) as Row;
};

describe("resumeTitleFor", () => {
  test("names the role and the company", () => {
    expect(resumeTitleFor({ role: " Frontend Engineer ", company: "Paystack" })).toBe(
      "Frontend Engineer at Paystack",
    );
  });

  test("stays within the 120 characters a resume title allows", () => {
    const title = resumeTitleFor({ role: "R".repeat(120), company: "Company" });
    expect(title).toHaveLength(120);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("makeResumeForApplication", () => {
  test("copies the resume as 'Role at Company' with the job's description and links it", async () => {
    const result = await makeResumeForApplication("app_1", "resume_1");
    const copy = copyOf(result);

    expect(copy).toMatchObject({
      userId: "user_1",
      title: "Frontend Engineer at Paystack",
      jobDescription: JOB_DESCRIPTION,
      firstName: "Ada",
      template: "aurora",
    });
    expect(applications[0].resumeId).toBe(copy.id);

    // The copy has its own rows, and its section points at its own field.
    const rows = db.rowsOf(copy.id as string);
    expect(rows.skills.map((s) => s.name)).toEqual(["React"]);
    expect(rows.otherFields).toHaveLength(1);
    expect(rows.otherFields[0].id).not.toBe("field_1");
    expect(rows.sections.map((s) => s.otherFieldId)).toEqual([rows.otherFields[0].id]);

    // The source is untouched.
    expect(db.resume.jobDescription).toBe("An older job description");
    expect(db.rowsOf("resume_1").sections.map((s) => s.otherFieldId)).toEqual(["field_1"]);
  });

  test("scores the copy against the job's description", async () => {
    const copy = copyOf(await makeResumeForApplication("app_1", "resume_1"));
    const source = await db.prisma.resume.findUnique({ where: { id: "resume_1" } });
    expect(copy.atsScore).toBe(scoreResume({ ...source, jobDescription: JOB_DESCRIPTION } as Parameters<typeof scoreResume>[0]));
    expect(copy.atsScore).not.toBe(1);
  });

  test("a job without a description keeps the source's own", async () => {
    applications = [application({ jobDescription: "  " })];
    const copy = copyOf(await makeResumeForApplication("app_1", "resume_1"));
    expect(copy.jobDescription).toBe("An older job description");
    expect(copy.atsScore).toBe(1);
  });

  test("replaces the resume linked before, which stays as it is", async () => {
    applications = [application({ resumeId: "resume_1" })];
    const copy = copyOf(await makeResumeForApplication("app_1", "resume_1"));
    expect(applications[0].resumeId).toBe(copy.id);
    expect(db.resume.isDeleted).toBe(false);
  });

  test("at the Free plan's resume limit nothing is copied, and the result says a plan would allow it", async () => {
    atResumeLimit = true;
    expect(await makeResumeForApplication("app_1", "resume_1")).toEqual({
      ok: false,
      error: "You've reached your 2-resume limit on the Free plan.",
      upgrade: true,
    });
    expect(db.created).toEqual([]);
    expect(applications[0].resumeId).toBeNull();
  });

  test("another user's job is not found, and nothing is copied", async () => {
    applications = [application({ userId: "user_2" })];
    await expect(makeResumeForApplication("app_1", "resume_1")).rejects.toThrow("Application not found");
    expect(db.created).toEqual([]);
  });

  test("a resume the user can't copy is refused with a message to choose another", async () => {
    const message = "That resume isn't available any more. Choose another one.";
    expect(await makeResumeForApplication("app_1", "resume_9")).toEqual({ ok: false, error: message });

    db.resume.isDeleted = true;
    expect(await makeResumeForApplication("app_1", "resume_1")).toEqual({ ok: false, error: message });

    db.resume.isDeleted = false;
    db.resume.userId = "user_2";
    expect(await makeResumeForApplication("app_1", "resume_1")).toEqual({ ok: false, error: message });
    expect(db.created).toEqual([]);
  });

  test("no resume chosen is an input error", async () => {
    expect(await makeResumeForApplication("app_1", "")).toEqual({
      ok: false,
      error: "Choose a resume to start from.",
    });
  });

  test("a job deleted before the link is made rolls the copy back", async () => {
    db.hooks.beforeTransaction.push(() => {
      applications = [];
    });
    await expect(makeResumeForApplication("app_1", "resume_1")).rejects.toThrow("Application not found");
    expect(db.created).toEqual([]);
    for (const list of CHILD_LISTS) {
      expect({ list, rows: db.lists[list].filter((row) => row.resumeId !== "resume_1") }).toEqual({
        list,
        rows: [],
      });
    }
  });
});

describe("the cover letter goes with the copy", () => {
  const LETTER = { resumeId: "resume_1", userId: "user_1", company: "Kuda", role: "Lead", recipient: "Ms Bello", body: "One.\n\nTwo." };

  test("Duplicate copies the letter as it is", async () => {
    db.storeLetter(LETTER);
    const result = await cloneResume("resume_1");
    const copyId = (result as { id: string }).id;
    expect(db.letterOf(copyId)).toMatchObject({ ...LETTER, resumeId: copyId });
    expect(db.letterOf("resume_1")).toMatchObject(LETTER);
  });

  test("a resume for a job copies the letter, addressed to that job", async () => {
    db.storeLetter(LETTER);
    const copy = copyOf(await makeResumeForApplication("app_1", "resume_1"));
    expect(db.letterOf(copy.id as string)).toMatchObject({
      resumeId: copy.id,
      userId: "user_1",
      company: "Paystack",
      role: "Frontend Engineer",
      recipient: "Ms Bello",
      body: "One.\n\nTwo.",
    });
  });

  test("no letter, nothing to copy", async () => {
    const copy = copyOf(await makeResumeForApplication("app_1", "resume_1"));
    expect(db.letterOf(copy.id as string)).toBeNull();
  });

  test("a copy rolled back takes its letter with it", async () => {
    db.storeLetter(LETTER);
    db.hooks.beforeTransaction.push(() => {
      applications = [];
    });
    await expect(makeResumeForApplication("app_1", "resume_1")).rejects.toThrow("Application not found");
    expect(db.created).toEqual([]);
    expect(db.log.filter((entry) => entry === "coverLetter.create")).toHaveLength(1);
    // Only the source's letter is left.
    expect(db.letters.map((letter) => letter.resumeId)).toEqual(["resume_1"]);
  });
});

describe("cloneResume through the shared copy", () => {
  test("keeps the source's job description and score", async () => {
    const result = await cloneResume("resume_1");
    expect(result.ok).toBe(true);
    expect(db.created).toEqual([
      expect.objectContaining({
        title: "Copy of Frontend CV",
        jobDescription: "An older job description",
        atsScore: 1,
      }),
    ]);
  });
});

describe("getResumeJob", () => {
  test("names the job changed most recently that the resume is linked to", async () => {
    applications = [
      application({ id: "app_1", resumeId: "resume_1", role: "Older", updatedAt: new Date("2026-12-01") }),
      application({ id: "app_2", resumeId: "resume_1", role: "Newer", updatedAt: new Date("2026-12-27") }),
      application({ id: "app_3", resumeId: "resume_2", role: "Other resume" }),
    ];
    expect(await getResumeJob("resume_1")).toEqual({ id: "app_2", role: "Newer", company: "Paystack" });
  });

  test("another user's jobs don't count", async () => {
    applications = [application({ userId: "user_2", resumeId: "resume_1" })];
    expect(await getResumeJob("resume_1")).toBeNull();
  });
});
