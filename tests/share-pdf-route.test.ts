import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ReactElement } from "react";
import { fakeLimitModels, resetTables } from "./fake-limit-tables";

type Shared = { share: { id: string; userId: string; slug: string }; resume: Record<string, unknown> };

let shared: Shared | null = null;
let printed: { html: string; margins: string }[] = [];

mock.module("@/lib/db", () => ({ prisma: { ...fakeLimitModels } }));
mock.module("server-only", () => ({}));
// The lookup's own rules are tested in share-link.test.ts.
mock.module("@/features/share/public-resume", () => ({
  findSharedResume: async () => shared,
  sharedResumeElement: (resume: Record<string, unknown>) => ({ resume }),
}));
mock.module("@/lib/pdf", () => ({
  printableHtml: async (element: ReactElement & { resume: Record<string, unknown> }) => JSON.stringify(element.resume),
}));
mock.module("@/server/action/pdf.action", () => ({
  generatePdf: async (html: string, margins: string) => {
    printed.push({ html, margins });
    return new Blob(["%PDF"], { type: "application/pdf" });
  },
}));

const { GET } = await import("@/app/r/[slug]/pdf/route");
const { RATE_LIMITS } = await import("@/lib/rate-limit");

const download = (ip = "203.0.113.7") =>
  GET(new Request("http://localhost/r/0123456789AB/pdf", { headers: { "x-real-ip": ip } }), {
    params: Promise.resolve({ slug: "0123456789AB" }),
  });

beforeEach(() => {
  resetTables();
  printed = [];
  shared = {
    share: { id: "share_1", userId: "user_1", slug: "0123456789AB" },
    resume: { firstName: "Ada", lastName: "Okafor", jobTitle: ["Data Analyst"], template: "aurora", email: null, phone: null },
  };
});

describe("shared resume PDF", () => {
  test("anyone with the link gets the PDF, kept out of search results", async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Content-Disposition")).toContain('filename="Ada Okafor - Data Analyst.pdf"');
    expect(printed).toEqual([{ html: JSON.stringify(shared!.resume), margins: "resume" }]);
  });

  test("a link that doesn't work is a 404, also kept out of search results", async () => {
    shared = null;
    const res = await download();
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(printed).toEqual([]);
  });

  test("one visitor is limited first, before the link's or everyone's budget is touched", async () => {
    for (let i = 0; i < RATE_LIMITS.sharePdfIp.limit; i++) expect((await download()).status).toBe(200);
    const res = await download();
    expect(res.status).toBe(429);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    // Another visitor still gets one: the blocked requests didn't count against the link.
    expect((await download("198.51.100.4")).status).toBe(200);
    expect(printed).toHaveLength(RATE_LIMITS.sharePdfIp.limit + 1);
  });

  test("rotating IPs still runs into the link's limit", async () => {
    for (let i = 0; i < RATE_LIMITS.sharePdfLink.limit; i++) {
      expect((await download(`192.0.2.${i}`)).status).toBe(200);
    }
    expect((await download("192.0.2.250")).status).toBe(429);
    expect(printed).toHaveLength(RATE_LIMITS.sharePdfLink.limit);
  });
});
