import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ReactElement } from "react";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import { fakeLimitModels, resetTables } from "./fake-limit-tables";

type Row = Record<string, unknown>;

let resume: Row | null = null;
let jobs: Row[] = [];
let letters: Row[] = [];
let printed: { html: string; margins: string }[] = [];
let jobLookups: unknown[] = [];
let resumeLookups: string[] = [];

const matches = (row: Row, where: Row) => Object.entries(where).every(([key, value]) => row[key] === value);

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    jobApplication: {
      // Only what the route selects: the job's fields and its letter.
      findFirst: async ({ where }: { where: Row }) => {
        jobLookups.push(where);
        const job = jobs.find((j) => matches(j, where));
        if (!job) return null;
        const letter = letters.find((l) => l.jobApplicationId === job.id);
        return {
          company: job.company,
          role: job.role,
          resumeId: job.resumeId,
          coverLetter: letter ? { recipient: letter.recipient, body: letter.body } : null,
        };
      },
    },
  },
}));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
// The real one is scoped to the signed-in owner and skips deleted resumes.
mock.module("@/features/resume/actions/resume.actions", () => ({
  getResume: async (id: string) => {
    resumeLookups.push(id);
    return resume?.id === id ? resume : null;
  },
}));
// The page as rendered, without fetching the stylesheet.
mock.module("@/lib/pdf", () => ({
  printableHtml: async (page: ReactElement) => (await import("react-dom/server")).renderToString(page),
}));
mock.module("@/server/action/pdf.action", () => ({
  generatePdf: async (html: string, margins: string) => {
    printed.push({ html, margins });
    return new Blob(["%PDF"], { type: "application/pdf" });
  },
}));

const { GET } = await import("@/app/api/applications/[id]/cover-letter/pdf/route");
const { RATE_LIMITS } = await import("@/lib/rate-limit");
const { letterDate } = await import("@/features/cover-letter/components/letter-document");

const download = (query = "", id = "job_1") =>
  GET(new Request(`http://localhost/api/applications/${id}/cover-letter/pdf${query}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  resetTables();
  printed = [];
  jobLookups = [];
  resumeLookups = [];
  resume = {
    id: "resume_1",
    userId: "user_1",
    isDeleted: false,
    template: "aurora",
    colorHex: "default",
    firstName: "Ada",
    lastName: "Okafor",
    email: "ada@example.com",
    jobTitle: ["Data Analyst"],
    summary: "",
    ...Object.fromEntries(CHILD_LISTS.map((list) => [list, []])),
  };
  jobs = [{ id: "job_1", userId: "user_1", resumeId: "resume_1", company: "Check Co", role: "Data analyst" }];
  letters = [
    {
      id: "letter_1",
      jobApplicationId: "job_1",
      userId: "user_1",
      recipient: "Ms Bello",
      body: "I write the weekly SQL reports at Kuda.\n\nI'd welcome a conversation <script>alert(1)</script>.",
    },
  ];
});

describe("cover letter PDF route", () => {
  test("prints the job's letter in its resume's look, with letter margins and a named file", async () => {
    const res = await download("?date=2026-12-30");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain('filename="Ada Okafor - Cover letter - Check Co.pdf"');
    expect(printed).toHaveLength(1);
    const { html, margins } = printed[0];
    expect(margins).toBe("letter");
    expect(html).toContain("resume-preview-container");
    for (const text of ["Ada Okafor", "30 December 2026", "Check Co", "Re: <!-- -->Data analyst", "Dear Ms Bello,", "Yours sincerely,"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("I write the weekly SQL reports at Kuda.");
    // The body is text, never markup.
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  test("a missing or impossible date prints the server's date", async () => {
    await download("?date=2026-02-31");
    await download("?date=tomorrow");
    await download();
    for (const { html } of printed) expect(html).toContain(letterDate());
  });

  test("the job is looked up for the signed-in user, and the look comes from the job's own resume", async () => {
    jobs = [{ ...jobs[0], resumeId: "resume_9" }];
    resume = { ...resume, id: "resume_9" };
    expect((await download()).status).toBe(200);
    expect(jobLookups).toEqual([{ id: "job_1", userId: "user_1" }]);
    expect(resumeLookups).toEqual(["resume_9"]);
  });

  test("another user's job is not found, and nothing is printed", async () => {
    jobs = [{ ...jobs[0], userId: "user_2" }];
    const res = await download();
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Job not found");
    expect(resumeLookups).toEqual([]);
    expect(printed).toEqual([]);
  });

  test("a job with no resume, or a deleted or someone else's one, says to link a resume", async () => {
    for (const setup of [() => (jobs = [{ ...jobs[0], resumeId: null }]), () => (resume = null)]) {
      setup();
      const res = await download();
      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe("Link a resume to this job first. The letter uses its design and header.");
    }
    expect(printed).toEqual([]);
  });

  test("no letter, or a blank one, says to write it first", async () => {
    for (const next of [[], [{ ...letters[0], body: " \n\n " }]]) {
      letters = next;
      const res = await download();
      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe("There's no letter to download yet. Write it first.");
    }
    expect(printed).toEqual([]);
  });

  test("shares the PDF limit: a 429 with Retry-After, before any work", async () => {
    for (let i = 0; i < RATE_LIMITS.pdf.limit; i++) expect((await download()).status).toBe(200);
    const res = await download();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(printed).toHaveLength(RATE_LIMITS.pdf.limit);
  });
});
