import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const toasts: { kind: string; message: string }[] = [];
const saved: { name: string; type: string }[] = [];
const requested: string[] = [];
let respond: () => Response = () => new Response("");

const realUtils = await import("@/lib/utils");
mock.module("@/lib/utils", () => ({
  ...realUtils,
  downloadObject: (name: string, blob: Blob) => saved.push({ name, type: blob.type }),
}));
mock.module("sonner", () => ({
  toast: {
    success: (message: string) => toasts.push({ kind: "success", message }),
    error: (message: string) => toasts.push({ kind: "error", message }),
    warning: (message: string) => toasts.push({ kind: "warning", message }),
  },
}));

const { downloadResumeFile } = await import("@/components/download-file-button");

const originalFetch = globalThis.fetch;
const originalError = console.error;

beforeEach(() => {
  toasts.length = 0;
  saved.length = 0;
  requested.length = 0;
  globalThis.fetch = (async (url: string) => {
    requested.push(url);
    return respond();
  }) as typeof fetch;
  console.error = () => {};
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  console.error = originalError;
});

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("downloadResumeFile", () => {
  test("a Word file is fetched from the docx route and saved under the server's name", async () => {
    respond = () =>
      new Response(new Blob(["PK"], { type: DOCX }), {
        headers: { "Content-Disposition": "attachment; filename=\"Ada.docx\"; filename*=UTF-8''Ad%E1%BB%8Da%20Okafor.docx" },
      });
    expect(await downloadResumeFile("resumeWord", "resume 1")).toBe(true);
    expect(requested).toEqual(["/api/resumes/resume%201/docx"]);
    expect(saved).toEqual([{ name: "Adọa Okafor.docx", type: DOCX }]);
    expect(toasts).toEqual([{ kind: "success", message: "Word file downloaded" }]);
  });

  test("the PDF keeps its own route and wording", async () => {
    respond = () => new Response(new Blob(["%PDF"], { type: "application/pdf" }));
    expect(await downloadResumeFile("resume", "r1")).toBe(true);
    expect(requested).toEqual(["/api/resumes/r1/pdf"]);
    expect(saved).toEqual([{ name: "resume.pdf", type: "application/pdf" }]);
    expect(toasts).toEqual([{ kind: "success", message: "PDF downloaded" }]);
  });

  test("too many downloads shows what the server says, and saves nothing", async () => {
    respond = () => Response.json({ error: "Too many requests. Try again in 40 seconds." }, { status: 429 });
    expect(await downloadResumeFile("resumeWord", "r1")).toBe(false);
    expect(saved).toEqual([]);
    expect(toasts).toEqual([{ kind: "warning", message: "Too many requests. Try again in 40 seconds." }]);
  });

  test("a 404 with a reason shows the reason", async () => {
    respond = () => Response.json({ error: "Resume not found" }, { status: 404 });
    expect(await downloadResumeFile("resumeWord", "r1")).toBe(false);
    expect(toasts).toEqual([{ kind: "error", message: "Resume not found" }]);
  });

  test("anything else names the file it couldn't make", async () => {
    respond = () => new Response("boom", { status: 500 });
    expect(await downloadResumeFile("resumeWord", "r1")).toBe(false);
    expect(saved).toEqual([]);
    expect(toasts).toEqual([
      { kind: "error", message: "Couldn't create the Word file. Check your connection and download again." },
    ]);
  });
});
