import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeLimitModels, resetTables } from "./fake-limit-tables";

let getResumeCalls = 0;

mock.module("@/lib/db", () => ({ prisma: { ...fakeLimitModels } }));
mock.module("@/server/action", () => ({ getUserId: async () => "user_1" }));
mock.module("@/features/resume/actions/resume.actions", () => ({
  getResume: async () => {
    getResumeCalls++;
    return null;
  },
}));
mock.module("@/server/action/pdf.action", () => ({
  generatePdf: async () => {
    throw new Error("not reached");
  },
}));

const { GET } = await import("@/app/api/resumes/[id]/pdf/route");
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const download = () =>
  GET(new Request("http://localhost/api/resumes/r1/pdf"), { params: Promise.resolve({ id: "r1" }) });

beforeEach(() => {
  resetTables();
  getResumeCalls = 0;
});

describe("PDF route", () => {
  test("too many downloads in a minute get a 429 with Retry-After, before any work", async () => {
    for (let i = 0; i < RATE_LIMITS.pdf.limit; i++) expect((await download()).status).toBe(404);
    const res = await download();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await res.json()).error).toMatch(/^Too many requests/);
    expect(getResumeCalls).toBe(RATE_LIMITS.pdf.limit);
  });
});
