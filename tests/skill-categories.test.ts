import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Step } from "@/features/editor/types/editor-resume.type";
import type { TemplateResume } from "@/features/editor/components/templates/shared";
import { fullResume } from "./fixtures-resume";

const { keepSkillCategories, skillCategory, skillGroups } = await import("@/lib/skill-categories");
const { RESUME_TEMPLATES } = await import("@/features/editor/resource/templates");
const { ResumeTemplateRenderer } = await import("@/features/editor/components/resume-template-renderer");
const { extractStepText } = await import("@/features/editor/components/templates/diff-template");
const { mergeAIResult } = await import("@/hooks/use-resume-ai");
const { runWithDom } = await import("@/lib/dom");

const mixed = [
  { name: "React", category: "TECHNICAL" },
  { name: "Mentoring", category: "SOFT" },
  { name: "TypeScript" }, // no category: technical
  { name: "Public speaking", category: "SOFT" },
  { name: "Driving licence", category: "OTHER" },
];

describe("skillGroups", () => {
  test("no skills, no groups", () => {
    expect(skillGroups([])).toEqual([]);
  });

  test("one category is one plain list, in the same order", () => {
    const skills = [{ name: "Mentoring", category: "SOFT" }, { name: "Writing", category: "SOFT" }];
    expect(skillGroups(skills)).toEqual([{ category: "SOFT", heading: null, skills }]);
  });

  test("mixed categories: technical, soft, other, each keeping its order", () => {
    expect(skillGroups(mixed).map((g) => [g.heading, g.skills.map((s) => s.name)])).toEqual([
      ["Technical", ["React", "TypeScript"]],
      ["Soft skills", ["Mentoring", "Public speaking"]],
      ["Other", ["Driving licence"]],
    ]);
  });

  test("a missing or unknown category counts as technical", () => {
    for (const value of [undefined, null, "", "technical", "Soft", "HARD"]) {
      expect(skillCategory(value)).toBe("TECHNICAL");
    }
    expect(skillGroups([{ name: "A" }, { name: "B", category: "TECHNICAL" }, { name: "C", category: "x" }])).toHaveLength(1);
  });
});

describe("keepSkillCategories", () => {
  const before = [{ name: "React", category: "TECHNICAL" }, { name: "Mentoring", category: "OTHER" }, { name: "Go" }];

  test("a skill the resume had keeps its category, matched by name ignoring case and spaces", () => {
    const after = keepSkillCategories(before, [
      { name: " mentoring ", category: "SOFT", level: "EXPERT" },
      { name: "REACT", category: "SOFT" },
      { name: "Go", category: "SOFT" },
    ]);
    expect(after).toEqual([
      { name: " mentoring ", category: "OTHER", level: "EXPERT" },
      { name: "REACT", category: "TECHNICAL" },
      { name: "Go", category: "TECHNICAL" },
    ]);
  });

  test("a new skill gets the AI's category when it's one we store, otherwise technical", () => {
    expect(
      keepSkillCategories(before, [
        { name: "Negotiation", category: "SOFT" },
        { name: "Docker", category: "Technical" },
        { name: "Chess" },
      ]).map((s) => s.category),
    ).toEqual(["SOFT", "TECHNICAL", "TECHNICAL"]);
  });

  test("an AI rewrite keeps the user's categories and replaces the other sections", () => {
    const steps = [
      { id: "summary", data: { summary: "Old" } },
      { id: "skills", data: { skills: [{ name: "Mentoring", level: "ADVANCED", category: "OTHER" }] } },
    ] as Step[];
    const merged = mergeAIResult(steps, [
      { id: "summary", heading: "Summary", content: { summary: "New" } },
      {
        id: "skills",
        heading: "Skills",
        content: { skills: [{ name: "Mentoring", level: "EXPERT", category: "SOFT" }, { name: "Coaching", category: "soft" }] },
      },
    ] as never);
    expect(merged.map((s) => s.data)).toEqual([
      { summary: "New" },
      {
        skills: [
          { name: "Mentoring", level: "EXPERT", category: "OTHER" },
          { name: "Coaching", category: "TECHNICAL" },
        ],
      },
    ]);
  });
});

describe("templates", () => {
  const render = (templateId: string, skills: { name: string; category?: string }[]) => {
    const template = RESUME_TEMPLATES.find((t) => t.id === templateId)!;
    const data: TemplateResume = { ...fullResume, skills, sections: [{ id: "header" }, { id: "skills" }] };
    return runWithDom(() =>
      renderToStaticMarkup(createElement(ResumeTemplateRenderer, { template, data, colorHex: "default" })),
    );
  };

  test("there are templates to check", () => {
    expect(RESUME_TEMPLATES.length).toBeGreaterThanOrEqual(15);
  });

  for (const { id } of RESUME_TEMPLATES) {
    test(`${id}: mixed categories show a heading per group`, () => {
      const html = render(id, mixed);
      for (const text of ["Technical", "Soft skills", "Other", "React", "Mentoring", "Driving licence"]) {
        expect({ id, text, shown: html.includes(text) }).toEqual({ id, text, shown: true });
      }
    });

    test(`${id}: one category looks the same as before, with no headings`, () => {
      const plain = render(id, [{ name: "Mentoring" }, { name: "Writing" }]);
      expect(render(id, [{ name: "Mentoring", category: "SOFT" }, { name: "Writing", category: "SOFT" }])).toBe(plain);
      expect(plain).not.toContain("Soft skills");
      expect(plain).toContain("Mentoring");
    });
  }
});

describe("AI diff view", () => {
  const text = (skills: unknown[]) => extractStepText({ id: "skills", data: { skills } } as Step);

  test("one category is one line, as before", () => {
    expect(text([{ name: "React" }, { name: "Go" }])).toBe("React, Go");
  });

  test("mixed categories are one line per group", () => {
    expect(text(mixed)).toBe(
      "Technical: React, TypeScript\nSoft skills: Mentoring, Public speaking\nOther: Driving licence",
    );
  });
});
