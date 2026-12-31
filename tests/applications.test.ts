import { beforeEach, describe, expect, mock, test } from "bun:test";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import { COLUMNS, storeRow } from "./fake-resume-db";
import { fakeLimitModels, resetTables, tables } from "./fake-limit-tables";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

let userId = "user_1";
let applications: Row[] = [];
let resumes: Row[] = [];
let resumeLoads: string[][] = [];
let letters: Row[] = [];
let clock = Date.parse("2026-12-28T10:00:00.000Z");
const tick = () => new Date((clock += 1000));

/** Equality, `{ in }` and `{ gte }`, the filters the actions use. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const filter = value as { in?: unknown[]; gte?: Date };
      if (filter.in) return filter.in.includes(row[key]);
      if (filter.gte) return row[key] instanceof Date && (row[key] as Date) >= filter.gte;
    }
    return row[key] === value;
  });
}

const APPLICATION_COLUMNS = new Set(COLUMNS.JobApplication.map((c) => c.name));

/** A row as Postgres would store it: defaults filled in, unknown columns refused. */
function storeApplication(input: Row): Row {
  const row: Row = { id: `app_${applications.length + 1}`, createdAt: tick(), updatedAt: new Date(clock) };
  for (const column of COLUMNS.JobApplication) {
    if (row[column.name] === undefined) row[column.name] = column.default ?? null;
  }
  for (const [key, value] of Object.entries(input)) {
    if (!APPLICATION_COLUMNS.has(key)) throw new Error(`Unknown argument \`${key}\` for JobApplication`);
    if (value !== undefined) row[key] = value;
  }
  for (const key of ["userId", "company", "role"]) if (row[key] == null) throw new Error(`${key} is required`);
  return row;
}

type Shape = { include?: { resume?: unknown }; select?: Record<string, boolean> };

function shape(row: Row, { include, select }: Shape): Row {
  if (select) return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));
  if (!include?.resume) return { ...row };
  const resume = resumes.find((r) => r.id === row.resumeId);
  return {
    ...row,
    resume: resume ? { id: resume.id, title: resume.title, isDeleted: resume.isDeleted } : null,
  };
}

const jobApplication = {
  findMany: async (args: Shape & { where: Where; orderBy: Record<string, "asc" | "desc">; take: number }) => {
    const [[key, direction]] = Object.entries(args.orderBy);
    const sign = direction === "asc" ? 1 : -1;
    return applications
      .filter((row) => matches(row, args.where))
      .sort((a, b) => sign * ((a[key] as Date).getTime() - (b[key] as Date).getTime()))
      .slice(0, args.take)
      .map((row) => shape(row, args));
  },
  findFirst: async (args: Shape & { where: Where }) => {
    const row = applications.find((r) => matches(r, args.where));
    return row ? shape(row, args) : null;
  },
  create: async (args: Shape & { data: Row }) => {
    const row = storeApplication(args.data);
    applications.push(row);
    return shape(row, args);
  },
  update: async (args: Shape & { where: Where; data: Row }) => {
    const row = applications.find((r) => matches(r, args.where));
    if (!row) throw new Error("No record was found for an update.");
    for (const [key, value] of Object.entries(args.data)) {
      if (!APPLICATION_COLUMNS.has(key)) throw new Error(`Unknown argument \`${key}\` for JobApplication`);
      if (value !== undefined) row[key] = value;
    }
    row.updatedAt = tick();
    return shape(row, args);
  },
  deleteMany: async ({ where }: { where: Where }) => {
    const before = applications.length;
    applications = applications.filter((row) => !matches(row, where));
    return { count: before - applications.length };
  },
};

const resume = {
  findFirst: async ({ where }: { where: Where }) => {
    const row = resumes.find((r) => matches(r, where));
    return row ? { id: row.id } : null;
  },
  findMany: async ({ where }: { where: Where & { id: { in: string[] } } }) => {
    resumeLoads.push(where.id.in);
    return resumes.filter((r) => matches(r, where));
  },
};

const coverLetter = {
  // Only the board's query: the user's letters with words in them, on these jobs.
  findMany: async ({ where }: { where: { userId: string; jobApplicationId: { in: string[] }; body: { not: string } } }) =>
    letters
      .filter(
        (letter) =>
          letter.userId === where.userId &&
          where.jobApplicationId.in.includes(letter.jobApplicationId as string) &&
          letter.body !== where.body.not,
      )
      .map((letter) => ({ jobApplicationId: letter.jobApplicationId })),
};

mock.module("@/lib/db", () => ({ prisma: { ...fakeLimitModels, jobApplication, resume, coverLetter } }));
mock.module("@/server/action", () => ({ getUserId: async () => userId }));

const {
  createApplication,
  deleteApplication,
  getApplication,
  getApplications,
  getNextDeadlines,
  setApplicationStatus,
  updateApplication,
} = await import("@/features/applications/actions/applications.actions");
const { BOARD_LIMIT, appliedAtFor, parseApplicationInput } = await import(
  "@/features/applications/application-fields"
);
const { RATE_LIMITS } = await import("@/lib/rate-limit");
const { analyzeResume } = await import("@/features/ats/engine/analyze");
const { jobMatch } = await import("@/features/ats/engine/job-match");
const { parseResumeToTemplateResume } = await import("@/features/editor/helpers/resume-helpers");

/** A stored resume with its lists, as `include: RESUME_LISTS` returns it. */
function storedResume(id: string, extra: Row = {}): Row {
  const lists: Row = Object.fromEntries(CHILD_LISTS.map((list) => [list, []]));
  return {
    id,
    userId: "user_1",
    isDeleted: false,
    title: "Frontend CV",
    template: "aurora",
    firstName: "Ada",
    lastName: "Okafor",
    jobTitle: ["Frontend Engineer"],
    summary: "<p>Frontend engineer building React and TypeScript products.</p>",
    ...lists,
    workExperiences: [
      storeRow("workExperiences", {
        resumeId: id,
        position: "Frontend Engineer",
        company: "Paylane",
        startDate: "2022-03-01",
        isCurrent: true,
        description: "<ul><li>Built React and TypeScript dashboards used by 40,000 merchants.</li></ul>",
      }),
    ],
    skills: ["React", "TypeScript", "Next.js"].map((name, order) =>
      storeRow("skills", { resumeId: id, name, order }),
    ),
    sections: ["HEADER", "SUMMARY", "WORK_EXPERIENCE", "SKILLS"].map((sectionType, order) =>
      storeRow("sections", { resumeId: id, sectionType, title: sectionType, order }),
    ),
    ...extra,
  };
}

const JOB =
  "Senior Frontend Engineer. Requirements: React, TypeScript, GraphQL, Kubernetes and AWS. You will build dashboards with Next.js and mentor engineers.";

const ok = <T,>(result: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.data;
};

beforeEach(() => {
  resetTables();
  letters = [];
  userId = "user_1";
  applications = [];
  resumes = [storedResume("resume_1"), storedResume("resume_other", { userId: "user_2" })];
  resumeLoads = [];
});

describe("parseApplicationInput", () => {
  const parse = (input: Row) =>
    parseApplicationInput({ company: "Paylane", role: "Frontend Engineer", resumeId: "resume_1", ...input });
  const problem = (input: Row) => {
    try {
      parse(input);
      return null;
    } catch (error) {
      expect((error as Error).name).toBe("InputError");
      return (error as Error).message;
    }
  };

  test("trims the names and fills in the defaults", () => {
    expect(parseApplicationInput({ company: "  Paylane ", role: " Frontend Engineer\n", resumeId: "resume_1" })).toEqual({
      company: "Paylane",
      role: "Frontend Engineer",
      url: null,
      jobDescription: "",
      status: "SAVED",
      deadline: null,
      notes: "",
      resumeId: "resume_1",
    });
  });

  test("every job needs a resume", () => {
    for (const resumeId of [undefined, null, "", 7]) {
      expect({ resumeId, problem: problem({ resumeId }) }).toEqual({ resumeId, problem: "Choose the resume for this job." });
    }
    expect(problem({ resumeId: "x".repeat(65) })).not.toBeNull();
  });

  test("the company and job title are required and capped", () => {
    expect(problem({ company: "   " })).toBe("Add the company name.");
    expect(problem({ role: "" })).toBe("Add the job title.");
    expect(problem({ company: "x".repeat(121) })).toBe("Keep the company name under 120 characters.");
    expect(problem({ role: "x".repeat(121) })).toBe("Keep the job title under 120 characters.");
    expect(problem({ company: "x".repeat(120), role: "y".repeat(120) })).toBeNull();
  });

  test("links must be web addresses; a bare domain gets https", () => {
    expect(parse({ url: "paylane.com/jobs/1" }).url).toBe("https://paylane.com/jobs/1");
    expect(parse({ url: " http://jobs.example.co/a?b=1 " }).url).toBe("http://jobs.example.co/a?b=1");
    expect(parse({ url: "" }).url).toBeNull();
    const message = "Enter the job link as a web address, like https://example.com/jobs/123.";
    for (const url of ["javascript:alert(1)", "ftp://example.com/x", "https://localhost:3000", "data:text/html,hi", "not a link"]) {
      expect({ url, problem: problem({ url }) }).toEqual({ url, problem: message });
    }
    expect(problem({ url: `https://example.com/${"a".repeat(2_000)}` })).toBe("This link is too long.");
  });

  test("deadlines are calendar dates, stored as midnight UTC", () => {
    expect(parse({ deadline: "2027-01-15" }).deadline).toEqual(new Date("2027-01-15T00:00:00.000Z"));
    expect(parse({ deadline: "" }).deadline).toBeNull();
    expect(parse({ deadline: null }).deadline).toBeNull();
    for (const deadline of ["2027-02-30", "15/01/2027", "2027-1-5", "1999-12-31", "tomorrow"]) {
      expect({ deadline, problem: problem({ deadline }) }).toEqual({ deadline, problem: "Enter the deadline as a date." });
    }
  });

  test("the job description and notes have the copilot's limits", () => {
    expect(parse({ jobDescription: "  \n " }).jobDescription).toBe("");
    expect(parse({ jobDescription: JOB }).jobDescription).toBe(JOB);
    expect(problem({ jobDescription: "x".repeat(20_001) })).toStartWith("This job description is too long.");
    expect(problem({ jobDescription: "x".repeat(20_000) })).toBeNull();
    expect(problem({ notes: "x".repeat(5_001) })).toBe("Keep notes under 5,000 characters.");
  });

  test("an unknown status is refused", () => {
    expect(problem({ status: "HIRED" })).toBe("Choose a status.");
    expect(parse({ status: "INTERVIEW" }).status).toBe("INTERVIEW");
  });
});

describe("appliedAtFor", () => {
  const now = new Date("2027-01-10T09:00:00.000Z");
  const earlier = new Date("2027-01-02T09:00:00.000Z");

  test("set the first time the status is Applied or past it, then kept", () => {
    expect(appliedAtFor("SAVED", null, now)).toBeNull();
    expect(appliedAtFor("WITHDRAWN", null, now)).toBeNull();
    expect(appliedAtFor("REJECTED", null, now)).toBeNull();
    expect(appliedAtFor("APPLIED", null, now)).toEqual(now);
    expect(appliedAtFor("INTERVIEW", null, now)).toEqual(now);
    expect(appliedAtFor("OFFER", null, now)).toEqual(now);
    expect(appliedAtFor("SAVED", earlier, now)).toEqual(earlier);
    expect(appliedAtFor("APPLIED", earlier, now)).toEqual(earlier);
  });
});

describe("createApplication", () => {
  test("stores the application for the user and returns it", async () => {
    const created = ok(
      await createApplication({
        company: "Paylane",
        role: "Frontend Engineer",
        deadline: "2027-01-15",
        url: "paylane.com/jobs/1",
        resumeId: "resume_1",
      }),
    );
    expect(created).toMatchObject({
      company: "Paylane",
      role: "Frontend Engineer",
      url: "https://paylane.com/jobs/1",
      status: "SAVED",
      deadline: "2027-01-15",
      appliedAt: null,
      resume: { id: "resume_1", title: "Frontend CV" },
    });
    expect(applications).toHaveLength(1);
    expect(applications[0]).toMatchObject({ userId: "user_1", resumeId: "resume_1" });
  });

  test("created as Applied, it records when", async () => {
    const before = Date.now();
    const created = ok(await createApplication({ company: "Paylane", role: "Engineer", status: "APPLIED", resumeId: "resume_1" }));
    expect(created.appliedAt).toBeInstanceOf(Date);
    expect(created.appliedAt!.getTime()).toBeGreaterThanOrEqual(before);
  });

  test("a job without a resume is refused", async () => {
    // What an old client or a hand-made request could send.
    for (const resumeId of [undefined, null, ""] as string[]) {
      expect(await createApplication({ company: "Paylane", role: "Engineer", resumeId })).toEqual({
        ok: false,
        error: "Choose the resume for this job.",
      });
    }
    expect(applications).toHaveLength(0);
    expect(tables.rateLimit).toHaveLength(0);
  });

  test("links a resume only if it's the user's and not deleted", async () => {
    const linked = ok(await createApplication({ company: "Paylane", role: "Engineer", resumeId: "resume_1" }));
    expect(linked.resume).toEqual({ id: "resume_1", title: "Frontend CV" });

    resumes.push(storedResume("resume_gone", { isDeleted: true }));
    for (const resumeId of ["resume_other", "resume_gone", "no_such_resume"]) {
      const result = await createApplication({ company: "Kudi", role: "Engineer", resumeId });
      expect({ resumeId, result }).toEqual({
        resumeId,
        result: { ok: false, error: "That resume isn't available any more. Choose another one." },
      });
    }
    expect(applications).toHaveLength(1);
  });

  test("bad input is returned as a message and isn't counted against the rate limit", async () => {
    expect(await createApplication({ company: "", role: "Engineer", resumeId: "resume_1" })).toEqual({
      ok: false,
      error: "Add the company name.",
    });
    expect(tables.rateLimit).toHaveLength(0);
    expect(applications).toHaveLength(0);
  });

  test("a flood of adds hits the rate limit", async () => {
    const { limit } = RATE_LIMITS.applications;
    for (let i = 0; i < limit; i++) {
      ok(await createApplication({ company: `Company ${i}`, role: "Engineer", resumeId: "resume_1" }));
    }
    const result = await createApplication({ company: "One more", role: "Engineer", resumeId: "resume_1" });
    expect(result.ok).toBe(false);
    expect(result).toHaveProperty("retryAfter");
    expect(applications).toHaveLength(limit);
  });
});

describe("updateApplication and setApplicationStatus", () => {
  let id: string;
  beforeEach(async () => {
    id = ok(await createApplication({ company: "Paylane", role: "Engineer", resumeId: "resume_1", notes: "Ask Tolu" })).id;
  });

  test("the form replaces the fields", async () => {
    const updated = ok(
      await updateApplication(id, { company: "Paylane Ltd", role: "Senior Engineer", jobDescription: JOB, resumeId: "resume_1" }),
    );
    expect(updated).toMatchObject({
      company: "Paylane Ltd",
      role: "Senior Engineer",
      jobDescription: JOB,
      notes: "",
      resume: { id: "resume_1", title: "Frontend CV" },
    });
  });

  test("a job can't lose its resume, but can move to another of the user's resumes", async () => {
    for (const resumeId of [undefined, null, ""] as string[]) {
      expect(await updateApplication(id, { company: "Paylane", role: "Engineer", resumeId })).toEqual({
        ok: false,
        error: "Choose the resume for this job.",
      });
    }
    expect(applications[0].resumeId).toBe("resume_1");
    resumes.push(storedResume("resume_2", { title: "Backend CV" }));
    const relinked = ok(await updateApplication(id, { company: "Paylane", role: "Engineer", resumeId: "resume_2" }));
    expect(relinked.resume).toEqual({ id: "resume_2", title: "Backend CV" });
    expect(await updateApplication(id, { company: "Paylane", role: "Engineer", resumeId: "resume_other" })).toEqual({
      ok: false,
      error: "That resume isn't available any more. Choose another one.",
    });
    expect(applications[0].resumeId).toBe("resume_2");
  });

  test("sending back a linked resume that was deleted since saves without an error", async () => {
    resumes[0].isDeleted = true;
    const updated = ok(await updateApplication(id, { company: "Paylane", role: "Engineer", resumeId: "resume_1" }));
    expect(updated.resume).toBeNull();
    expect(applications[0].resumeId).toBe("resume_1");
  });

  test("appliedAt is set on the first move to Applied and kept after", async () => {
    const applied = ok(await setApplicationStatus(id, "APPLIED"));
    expect(applied.appliedAt).toBeInstanceOf(Date);
    const first = applied.appliedAt!.getTime();

    expect(ok(await setApplicationStatus(id, "SAVED")).appliedAt!.getTime()).toBe(first);
    expect(ok(await setApplicationStatus(id, "INTERVIEW")).appliedAt!.getTime()).toBe(first);
    const edited = ok(await updateApplication(id, { company: "Paylane", role: "Engineer", status: "APPLIED", resumeId: "resume_1" }));
    expect(edited.appliedAt!.getTime()).toBe(first);
  });

  test("an unknown status is refused", async () => {
    expect(await setApplicationStatus(id, "HIRED" as never)).toEqual({ ok: false, error: "Choose a status." });
    expect(applications[0].status).toBe("SAVED");
  });
});

describe("ownership", () => {
  test("another user can't read, change or delete an application", async () => {
    const id = ok(await createApplication({ company: "Paylane", role: "Engineer", resumeId: "resume_1" })).id;
    const before = structuredClone(applications);
    userId = "user_2";

    expect(await getApplication(id)).toBeNull();
    expect(await getApplications()).toEqual([]);
    await expect(updateApplication(id, { company: "Mine now", role: "Engineer", resumeId: "resume_1" })).rejects.toThrow(
      "Application not found",
    );
    await expect(setApplicationStatus(id, "OFFER")).rejects.toThrow("Application not found");
    await expect(deleteApplication(id)).rejects.toThrow("Application not found");
    expect(applications).toEqual(before);
  });

  test("deleting an application leaves its resume alone", async () => {
    const id = ok(await createApplication({ company: "Paylane", role: "Engineer", resumeId: "resume_1" })).id;
    await deleteApplication(id);
    expect(applications).toHaveLength(0);
    expect(resumes.map((r) => [r.id, r.isDeleted])).toEqual([
      ["resume_1", false],
      ["resume_other", false],
    ]);
  });
});

describe("getApplications", () => {
  test("newest first, at most BOARD_LIMIT, without the job descriptions", async () => {
    for (let i = 0; i <= BOARD_LIMIT; i++) {
      applications.push(storeApplication({ userId: "user_1", company: `Company ${i}`, role: "Engineer", jobDescription: i % 2 ? JOB : "" }));
    }
    applications.push(storeApplication({ userId: "user_2", company: "Not mine", role: "Engineer" }));

    const board = await getApplications();
    expect(board).toHaveLength(BOARD_LIMIT);
    expect(board[0].company).toBe(`Company ${BOARD_LIMIT}`);
    expect(board.at(-1)!.company).toBe("Company 1");
    expect(board.some((card) => card.company === "Not mine")).toBe(false);
    expect(board[0]).not.toHaveProperty("jobDescription");
    expect(board.map((card) => card.hasJobDescription).slice(0, 2)).toEqual([false, true]);
  });

  test("open applications with a job description and a resume get the editor's match", async () => {
    const expected = jobMatch(analyzeResume(parseResumeToTemplateResume(resumes[0] as never), { jobDescription: JOB }))!;
    expect(expected.percent).toBeGreaterThan(0);
    expect(expected.percent).toBeLessThan(100);

    resumes.push(storedResume("resume_gone", { isDeleted: true }));
    const add = (company: string, extra: Row) =>
      applications.push(storeApplication({ userId: "user_1", company, role: "Engineer", jobDescription: JOB, resumeId: "resume_1", ...extra }));
    add("Scored", {});
    add("Also scored", { status: "INTERVIEW" });
    add("Rejected", { status: "REJECTED" });
    add("Withdrawn", { status: "WITHDRAWN" });
    add("No description", { jobDescription: "" });
    add("No resume", { resumeId: null });
    add("Deleted resume", { resumeId: "resume_gone" });

    const board = Object.fromEntries((await getApplications()).map((card) => [card.company, card]));
    const match = { percent: expected.percent, matched: expected.matched, total: expected.total };
    expect(board["Scored"].match).toEqual(match);
    expect(board["Also scored"].match).toEqual(match);
    for (const company of ["Rejected", "Withdrawn", "No description", "No resume", "Deleted resume"]) {
      expect({ company, match: board[company].match }).toEqual({ company, match: null });
    }
    expect(board["Deleted resume"].resume).toBeNull();
    expect(board["Rejected"].resume).toEqual({ id: "resume_1", title: "Frontend CV" });
    // One read for the one resume both scored jobs use.
    expect(resumeLoads).toEqual([["resume_1"]]);
  });

  test("a card says whether its job has a written letter", async () => {
    // Ids come from the count, so each job goes in before the next is made.
    const add = (company: string) => {
      const row = storeApplication({ userId: "user_1", company, role: "Engineer" });
      applications.push(row);
      return row;
    };
    const written = add("Written");
    const cleared = add("Cleared");
    add("None");
    letters.push(
      { userId: "user_1", jobApplicationId: written.id, body: "Dear team" },
      { userId: "user_1", jobApplicationId: cleared.id, body: "" },
      // Someone else's letter on a job id that isn't theirs changes nothing.
      { userId: "user_2", jobApplicationId: cleared.id, body: "Not mine" },
    );
    const board = Object.fromEntries((await getApplications()).map((card) => [card.company, card.hasLetter]));
    expect(board).toEqual({ Written: true, Cleared: false, None: false });
  });

  test("with nothing to score, no resume is read", async () => {
    applications.push(storeApplication({ userId: "user_1", company: "Paylane", role: "Engineer" }));
    await getApplications();
    expect(resumeLoads).toEqual([]);
  });
});

describe("getNextDeadlines", () => {
  test("open applications only, soonest first, three by default", async () => {
    const day = (offset: number) => {
      const date = new Date();
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offset);
      return date;
    };
    const add = (company: string, offset: number, extra: Row = {}) =>
      applications.push(storeApplication({ userId: "user_1", company, role: "Engineer", deadline: day(offset), ...extra }));
    add("Next week", 7);
    add("Tomorrow", 1);
    add("Last week", -7);
    add("Yesterday", -1);
    add("Rejected", 2, { status: "REJECTED" });
    add("In a month", 30);
    add("Interview", 3, { status: "INTERVIEW" });
    applications.push(storeApplication({ userId: "user_2", company: "Not mine", role: "Engineer", deadline: day(1) }));
    applications.push(storeApplication({ userId: "user_1", company: "No deadline", role: "Engineer" }));

    const next = await getNextDeadlines();
    expect(next.map((d) => d.company)).toEqual(["Yesterday", "Tomorrow", "Interview"]);
    expect(next[1]).toEqual({ id: expect.any(String), company: "Tomorrow", role: "Engineer", status: "SAVED", deadline: day(1).toISOString().slice(0, 10) });
    expect((await getNextDeadlines(10)).map((d) => d.company)).toEqual(["Yesterday", "Tomorrow", "Interview", "Next week", "In a month"]);
  });
});
