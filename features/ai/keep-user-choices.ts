/**
 * What the AI may and may not change in skills and languages.
 *
 * The AI rewrites wording. A skill or language the resume already had (same
 * name, ignoring case and outer spaces) keeps the category and level the user
 * gave it: the diff the user reviews shows names only, so a changed level
 * would slip through unseen. A new one gets the AI's value when it's one the
 * database stores, otherwise a default. Any other value would make the save
 * fail on the enum column.
 */
import { SKILL_CATEGORIES } from "@/lib/skill-categories";

/** `SkillLevel` in prisma/schema.prisma. */
export const SKILL_LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "EXPERT"] as const;

/** `LanguageLevel` in prisma/schema.prisma. */
export const LANGUAGE_LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "FLUENT", "NATIVE"] as const;

type Choice = { key: string; allowed: readonly string[]; fallback: string };

type Named = { name?: string | null };

const sameName = (name: unknown) => (typeof name === "string" ? name.trim().toLowerCase() : "");

function keepChoices<T extends Named>(
  before: readonly Named[],
  after: readonly T[],
  choices: readonly Choice[],
): T[] {
  const known = new Map(before.map((item) => [sameName(item.name), item as Record<string, unknown>]));
  return after.map((item) => {
    const old = known.get(sameName(item.name));
    const kept: Record<string, string> = {};
    for (const { key, allowed, fallback } of choices) {
      const value = old ? old[key] : (item as Record<string, unknown>)[key];
      kept[key] = allowed.includes(value as string) ? (value as string) : fallback;
    }
    return { ...item, ...kept };
  });
}

/** Skills the AI sent back: category defaults to technical (the column default), level to intermediate (the form's). */
export function keepSkillChoices<T extends Named & { category?: string | null; level?: string | null }>(
  before: readonly (Named & { category?: string | null; level?: string | null })[],
  after: readonly T[],
) {
  return keepChoices(before, after, [
    { key: "category", allowed: SKILL_CATEGORIES, fallback: "TECHNICAL" },
    { key: "level", allowed: SKILL_LEVELS, fallback: "INTERMEDIATE" },
  ]) as (T & { category: string; level: string })[];
}

/** Languages the AI sent back: level defaults to intermediate (the form's). */
export function keepLanguageLevels<T extends Named & { level?: string | null }>(
  before: readonly (Named & { level?: string | null })[],
  after: readonly T[],
) {
  return keepChoices(before, after, [
    { key: "level", allowed: LANGUAGE_LEVELS, fallback: "INTERMEDIATE" },
  ]) as (T & { level: string })[];
}
