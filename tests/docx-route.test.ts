import { beforeEach, describe, expect, mock, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import mammoth from "mammoth";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import { fakeLimitModels, resetTables } from "./fake-limit-tables";

type Row = Record<string, unknown>;

let resume: Row | null = null;
let getResumeCalls = 0;

mock.module("server-only", () => ({}));
mock.module("@/lib/db", () => ({ prisma: { ...fakeLimitModels } }));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
// The real one is scoped to the signed-in owner and skips deleted resumes.
mock.module("@/features/resume/actions/resume.actions", () => ({
  getResume: async () => {
    getResumeCalls++;
    return resume;
  },
}));

const { GET } = await import("@/app/api/resumes/[id]/docx/route");
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const download = () =>
  GET(new Request("http://localhost/api/resumes/resume_1/docx"), { params: Promise.resolve({ id: "resume_1" }) });

beforeEach(() => {
  resetTables();
  getResumeCalls = 0;
  resume = {
    id: "resume_1",
    userId: "user_1",
    isDeleted: false,
    template: "aurora",
    colorHex: "default",
    title: "SECRET internal title",
    jobDescription: "SECRET job description text",
    atsScore: 87,
    photoUrl: "https://utfs.io/f/secret-photo.png",
    firstName: "Ada",
    lastName: "Okafor",
    email: "ada@example.com",
    jobTitle: ["Data Analyst"],
    summary: "<p>Analyst who ships weekly reports.</p>",
    ...Object.fromEntries(CHILD_LISTS.map((list) => [list, []])),
    sections: [{ sectionType: "WORK_EXPERIENCE", enabled: true, order: 1 }],
    workExperiences: [{ position: "Data Analyst", company: "Kuda", startDate: "2022-03-01", isCurrent: true, description: "<ul><li>Built SQL dashboards</li></ul>" }],
  };
});

describe("Word file route", () => {
  test("the owner gets a .docx named after them, with the resume and nothing private", async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(res.headers.get("Content-Disposition")).toContain('filename="Ada Okafor - Data Analyst.docx"');

    const buffer = Buffer.from(await res.arrayBuffer());
    const { value: text } = await mammoth.extractRawText({ buffer });
    for (const part of ["Ada Okafor", "Analyst who ships weekly reports.", "Kuda", "Built SQL dashboards"]) {
      expect(text).toContain(part);
    }
    const everything = Object.values(unzipSync(new Uint8Array(buffer))).map((bytes) => strFromU8(bytes)).join("\n");
    expect(everything).not.toContain("SECRET");
    expect(everything).not.toContain("secret-photo");
  });

  test("someone else's, deleted or missing resume is a 404", async () => {
    resume = null;
    const res = await download();
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Resume not found");
  });

  test("too many downloads in a minute get a 429 with Retry-After, before any work", async () => {
    resume = null;
    for (let i = 0; i < RATE_LIMITS.docx.limit; i++) expect((await download()).status).toBe(404);
    const res = await download();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(getResumeCalls).toBe(RATE_LIMITS.docx.limit);
  });
});
