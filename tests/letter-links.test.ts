import { describe, expect, test } from "bun:test";
import { coverLetterHref, oldLetterLinkTarget } from "@/features/cover-letter/letter-links";

describe("letter links", () => {
  test("a job's letter page", () => {
    expect(coverLetterHref("job_1")).toBe("/applications/job_1/cover-letter");
    expect(coverLetterHref("a/b?c")).toBe("/applications/a%2Fb%3Fc/cover-letter");
  });

  test("an old editor link to a job's letter goes to its page", () => {
    expect(oldLetterLinkTarget({ id: "resume_1", view: "letter", job: "job_1" })).toBe("/applications/job_1/cover-letter");
  });

  test("any other editor address stays in the editor", () => {
    expect(oldLetterLinkTarget({ id: "resume_1" })).toBeNull();
    expect(oldLetterLinkTarget({ id: "resume_1", view: "letter" })).toBeNull();
    expect(oldLetterLinkTarget({ id: "resume_1", view: "letter", job: "" })).toBeNull();
    expect(oldLetterLinkTarget({ id: "resume_1", view: "letter", job: ["job_1", "job_2"] })).toBeNull();
    expect(oldLetterLinkTarget({ id: "resume_1", tailor: "1", job: "job_1" })).toBeNull();
  });
});
