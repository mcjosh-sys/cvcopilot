import { describe, expect, test } from "bun:test";
import type { Step } from "@/features/editor/types/editor-resume.type";
import { schemaEnums } from "./fake-resume-db";

const { keepLanguageLevels, keepSkillChoices, LANGUAGE_LEVELS, SKILL_LEVELS } = await import(
  "@/features/ai/keep-user-choices"
);
const { SKILL_CATEGORIES } = await import("@/lib/skill-categories");
const { mergeAIResult } = await import("@/hooks/use-resume-ai");

describe("the values allowed", () => {
  test("match the schema's enums", () => {
    const enums = schemaEnums();
    expect<string[]>([...SKILL_CATEGORIES]).toEqual(enums.SkillCategory);
    expect<string[]>([...SKILL_LEVELS]).toEqual(enums.SkillLevel);
    expect<string[]>([...LANGUAGE_LEVELS]).toEqual(enums.LanguageLevel);
  });
});

describe("keepSkillChoices", () => {
  const before = [
    { name: "React", category: "TECHNICAL", level: "EXPERT" },
    { name: "Mentoring", category: "OTHER", level: "ADVANCED" },
    { name: "Go" },
  ];

  test("a skill the resume had keeps its category and level, matched by name ignoring case and spaces", () => {
    expect(
      keepSkillChoices(before, [
        { name: " mentoring ", category: "SOFT", level: "BEGINNER" },
        { name: "REACT", category: "SOFT", level: "Expert" },
        { name: "Go", category: "SOFT", level: "EXPERT" },
      ]),
    ).toEqual([
      { name: " mentoring ", category: "OTHER", level: "ADVANCED" },
      { name: "REACT", category: "TECHNICAL", level: "EXPERT" },
      // Stored without them: the defaults, not the AI's.
      { name: "Go", category: "TECHNICAL", level: "INTERMEDIATE" },
    ]);
  });

  test("a new skill gets the AI's values when the database stores them, otherwise defaults", () => {
    expect(
      keepSkillChoices(before, [
        { name: "Negotiation", category: "SOFT", level: "ADVANCED" },
        { name: "Docker", category: "Technical", level: "pro" },
        { name: "Chess" },
      ]).map((s) => [s.category, s.level]),
    ).toEqual([
      ["SOFT", "ADVANCED"],
      ["TECHNICAL", "INTERMEDIATE"],
      ["TECHNICAL", "INTERMEDIATE"],
    ]);
  });
});

describe("keepLanguageLevels", () => {
  test("a language the resume had keeps its level; a new one gets a stored level or intermediate", () => {
    const before = [{ name: "Yoruba", level: "NATIVE" }];
    expect(
      keepLanguageLevels(before, [
        { name: "yoruba", level: "BEGINNER" },
        { name: "French", level: "FLUENT" },
        { name: "German", level: "C1" },
      ]),
    ).toEqual([
      { name: "yoruba", level: "NATIVE" },
      { name: "French", level: "FLUENT" },
      { name: "German", level: "INTERMEDIATE" },
    ]);
  });
});

describe("mergeAIResult", () => {
  test("rewritten sections replace the old ones; skills and languages keep the user's choices", () => {
    const steps = [
      { id: "summary", data: { summary: "Old" } },
      { id: "skills", data: { skills: [{ name: "Mentoring", level: "ADVANCED", category: "OTHER" }] } },
      { id: "languages", data: { languages: [{ name: "English", level: "NATIVE" }] } },
      { id: "awards", data: { awards: [{ title: "Kept" }] } },
    ] as Step[];
    const merged = mergeAIResult(steps, [
      { id: "summary", heading: "Summary", content: { summary: "New" } },
      {
        id: "skills",
        heading: "Skills",
        content: { skills: [{ name: "Mentoring", level: "EXPERT", category: "SOFT" }, { name: "Coaching", category: "soft", level: "high" }] },
      },
      {
        id: "languages",
        heading: "Languages",
        content: { languages: [{ name: "English", level: "FLUENT" }, { name: "Igbo", level: "Conversational" }] },
      },
    ] as never);
    expect(merged.map((s) => s.data)).toEqual([
      { summary: "New" },
      {
        skills: [
          { name: "Mentoring", level: "ADVANCED", category: "OTHER" },
          { name: "Coaching", category: "TECHNICAL", level: "INTERMEDIATE" },
        ],
      },
      {
        languages: [
          { name: "English", level: "NATIVE" },
          { name: "Igbo", level: "INTERMEDIATE" },
        ],
      },
      { awards: [{ title: "Kept" }] },
    ]);
  });
});
