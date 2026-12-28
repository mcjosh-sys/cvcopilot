import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ReactElement } from "react";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import { fakeLimitModels, resetTables } from "./fake-limit-tables";

type Row = Record<string, unknown>;

let resume: Row | null = null;
let letters: Row[] = [];
let printed: { html: string; margins: string }[] = [];
let letterLookups: unknown[] = [];

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    coverLetter: {
      findUnique: async ({ where }: { where: { resumeId: string } }) => {
        letterLookups.push(where);
        return letters.find((l) => l.resumeId === where.resumeId) ?? null;
      },
    },
  },
}));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
// The real one is scoped to the signed-in owner and skips deleted resumes.
mock.module("@/features/resume/actions/resume.actions", () => ({ getResume: async () => resume }));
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

const { GET } = await import("@/app/api/resumes/[id]/cover-letter/pdf/route");
const { RATE_LIMITS } = await import("@/lib/rate-limit");
const { letterDate } = await import("@/features/cover-letter/components/letter-document");

const download = (query = "") =>
  GET(new Request(`http://localhost/api/resumes/resume_1/cover-letter/pdf${query}`), {
    params: Promise.resolve({ id: "resume_1" }),
  });

beforeEach(() => {
  resetTables();
  printed = [];
  letterLookups = [];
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
  letters = [
    {
      id: "letter_1",
      resumeId: "resume_1",
      userId: "user_1",
      company: "Check Co",
      role: "Data analyst",
      recipient: "Ms Bello",
      body: "I write the weekly SQL reports at Kuda.\n\nI'd welcome a conversation <script>alert(1)</script>.",
    },
  ];
});

describe("cover letter PDF route", () => {
  test("prints the letter in the resume's look, with letter margins and a named file", async () => {
    const res = await download("?date=2026-12-30");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain('filename="Ada Okafor - Cover letter.pdf"');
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

  test("the letter is looked up by the owned resume, never by the id in the address", async () => {
    resume = { ...resume, id: "resume_9" };
    letters = [{ ...letters[0], resumeId: "resume_9" }];
    expect((await download()).status).toBe(200);
    expect(letterLookups).toEqual([{ resumeId: "resume_9" }]);
  });

  test("another user's or a deleted resume is not found, and nothing is printed", async () => {
    resume = null;
    const res = await download();
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Resume not found");
    expect(letterLookups).toEqual([]);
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
