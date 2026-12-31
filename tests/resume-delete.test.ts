import { beforeEach, describe, expect, mock, test } from "bun:test";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

let userId = "user_1";
let resumes: Row[] = [];
let jobs: Row[] = [];
let deletedPhotos: string[] = [];

/** Equality and `{ not }`, the filters the actions use. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && "not" in value) return row[key] !== value.not;
    return row[key] === value;
  });
}

const pick = (row: Row, select?: Record<string, boolean>) =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };

const resume = {
  findUnique: async ({ where, select }: { where: Where; select?: Record<string, boolean> }) => {
    const row = resumes.find((r) => matches(r, where));
    return row ? pick(row, select) : null;
  },
  findMany: async ({ where, select }: { where: Where; select?: Record<string, boolean> }) =>
    resumes
      .filter((r) => matches(r, where))
      .sort(
        (a, b) =>
          (b.updatedAt as Date).getTime() - (a.updatedAt as Date).getTime() ||
          String(a.id).localeCompare(String(b.id)),
      )
      .map((r) => pick(r, select)),
  update: async ({ where, data }: { where: Where; data: Row }) => {
    const row = resumes.find((r) => matches(r, where));
    if (!row) throw new Error("No record was found for an update.");
    Object.assign(row, data);
    return { ...row };
  },
  count: async ({ where }: { where: Where }) => resumes.filter((r) => matches(r, where)).length,
};

const jobApplication = {
  count: async ({ where }: { where: Where }) => jobs.filter((j) => matches(j, where)).length,
  updateMany: async ({ where, data }: { where: Where; data: Row }) => {
    const hit = jobs.filter((j) => matches(j, where));
    for (const job of hit) Object.assign(job, data);
    return { count: hit.length };
  },
};

const prisma = {
  resume,
  jobApplication,
  // A throw rolls everything back, as Postgres would.
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
    const saved = structuredClone({ resumes, jobs });
    try {
      return await run({ resume, jobApplication });
    } catch (error) {
      ({ resumes, jobs } = saved);
      throw error;
    }
  },
};

mock.module("@/lib/db", () => ({ prisma }));
mock.module("@/server/action", () => ({ getUserId: async () => userId }));
mock.module("@/lib/subscription", () => ({
  getUserPlan: async () => "PRO",
  checkResumeLimit: async () => {},
}));
mock.module("@/server/images", () => ({
  uploadPhoto: async () => "https://utfs.io/f/new-photo",
  deletePhoto: async (url: string) => {
    deletedPhotos.push(url);
  },
}));

const { deleteResume, getResumeDeleteInfo } = await import("@/features/resume/actions/resume.actions");

const storedResume = (id: string, extra: Row = {}): Row => ({
  id,
  userId: "user_1",
  title: "Frontend CV",
  isDeleted: false,
  photoUrl: null,
  updatedAt: new Date("2026-12-20T10:00:00Z"),
  ...extra,
});

const job = (id: string, resumeId: string | null, extra: Row = {}): Row => ({ id, userId: "user_1", resumeId, ...extra });

const GONE = "The resume you chose for its jobs isn't available any more. Choose another one.";

beforeEach(() => {
  userId = "user_1";
  deletedPhotos = [];
  resumes = [
    storedResume("resume_1", { photoUrl: "https://utfs.io/f/photo_1" }),
    storedResume("resume_2", { title: "Backend CV", updatedAt: new Date("2026-12-28T10:00:00Z") }),
    storedResume("resume_untitled", { title: null, updatedAt: new Date("2026-12-24T10:00:00Z") }),
    storedResume("resume_deleted", { isDeleted: true, updatedAt: new Date("2026-12-30T10:00:00Z") }),
    storedResume("resume_theirs", { userId: "user_2", updatedAt: new Date("2026-12-30T10:00:00Z") }),
  ];
  jobs = [];
});

describe("getResumeDeleteInfo", () => {
  test("counts the user's jobs on it and lists their other live resumes, newest first", async () => {
    jobs = [job("job_1", "resume_1"), job("job_2", "resume_1"), job("job_3", "resume_2")];
    expect(await getResumeDeleteInfo("resume_1")).toEqual({
      jobCount: 2,
      otherResumes: [
        { id: "resume_2", title: "Backend CV" },
        { id: "resume_untitled", title: "Untitled resume" },
      ],
    });
  });

  test("another user learns nothing about the resume's jobs", async () => {
    jobs = [job("job_1", "resume_1")];
    userId = "user_2";
    expect(await getResumeDeleteInfo("resume_1")).toEqual({
      jobCount: 0,
      otherResumes: [{ id: "resume_theirs", title: "Frontend CV" }],
    });
  });
});

describe("deleteResume", () => {
  test("deleting twice, as from two tabs: the second finds it gone", async () => {
    expect(await deleteResume("resume_1")).toEqual({ ok: true });
    expect(await deleteResume("resume_1")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(deletedPhotos).toEqual(["https://utfs.io/f/photo_1"]);
  });

  test("a resume no job uses is deleted, with its photo", async () => {
    jobs = [job("job_1", "resume_2")];
    expect(await deleteResume("resume_1")).toEqual({ ok: true });
    expect(resumes[0]).toMatchObject({ isDeleted: true, photoUrl: null });
    expect(deletedPhotos).toEqual(["https://utfs.io/f/photo_1"]);
    expect(jobs[0].resumeId).toBe("resume_2");
  });

  test("a photo a copy still shows stays", async () => {
    resumes[1].photoUrl = "https://utfs.io/f/photo_1";
    expect(await deleteResume("resume_1")).toEqual({ ok: true });
    expect(deletedPhotos).toEqual([]);
  });

  test("a resume jobs use isn't deleted without a resume for them to move to", async () => {
    jobs = [job("job_1", "resume_1"), job("job_2", "resume_1"), job("job_3", "resume_2")];
    const before = structuredClone({ resumes, jobs });
    expect(await deleteResume("resume_1")).toEqual({ ok: false, code: "RESUME_IN_USE", jobCount: 2 });
    expect({ resumes, jobs }).toEqual(before);
    expect(deletedPhotos).toEqual([]);
  });

  test("its jobs move to the chosen resume, then it's deleted", async () => {
    jobs = [job("job_1", "resume_1"), job("job_2", "resume_1"), job("job_3", "resume_untitled")];
    expect(await deleteResume("resume_1", { moveJobsTo: "resume_2" })).toEqual({ ok: true });
    expect(jobs.map((j) => [j.id, j.resumeId])).toEqual([
      ["job_1", "resume_2"],
      ["job_2", "resume_2"],
      ["job_3", "resume_untitled"],
    ]);
    expect(resumes[0].isDeleted).toBe(true);
    expect(deletedPhotos).toEqual(["https://utfs.io/f/photo_1"]);
  });

  test("a resume with no jobs can still be given somewhere to move them", async () => {
    expect(await deleteResume("resume_1", { moveJobsTo: "resume_2" })).toEqual({ ok: true });
    expect(resumes[0].isDeleted).toBe(true);
  });

  test("jobs don't move to a deleted, missing or someone else's resume, or the one being deleted", async () => {
    jobs = [job("job_1", "resume_1")];
    const before = structuredClone({ resumes, jobs });
    for (const moveJobsTo of ["resume_deleted", "resume_theirs", "no_such_resume", "resume_1"]) {
      expect({ moveJobsTo, result: await deleteResume("resume_1", { moveJobsTo }) }).toEqual({
        moveJobsTo,
        result: { ok: false, code: "MOVE_TARGET_GONE", error: GONE },
      });
    }
    expect({ resumes, jobs }).toEqual(before);
  });

  test("an empty or odd move target counts as none", async () => {
    jobs = [job("job_1", "resume_1")];
    for (const moveJobsTo of ["", 7, null] as never[]) {
      expect(await deleteResume("resume_1", { moveJobsTo })).toEqual({ ok: false, code: "RESUME_IN_USE", jobCount: 1 });
    }
    expect(resumes[0].isDeleted).toBe(false);
  });

  test("someone else's or an already deleted resume isn't found, and nothing changes", async () => {
    const before = structuredClone({ resumes, jobs });
    const notFound = { ok: false, code: "NOT_FOUND" } as const;
    expect(await deleteResume("resume_theirs")).toEqual(notFound);
    expect(await deleteResume("resume_deleted")).toEqual(notFound);
    userId = "user_2";
    expect(await deleteResume("resume_1", { moveJobsTo: "resume_theirs" })).toEqual(notFound);
    expect({ resumes, jobs }).toEqual(before);
    expect(deletedPhotos).toEqual([]);
  });
});
