/** A language's level as stored (the LanguageLevel enum), in picker order. */
export const LANGUAGE_LEVELS = [
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
  "FLUENT",
  "NATIVE",
] as const;

/** How each level reads to people. */
export const LANGUAGE_LEVEL_LABELS: Record<(typeof LANGUAGE_LEVELS)[number], string> = {
  BEGINNER: "Beginner",
  INTERMEDIATE: "Intermediate",
  ADVANCED: "Advanced",
  FLUENT: "Fluent",
  NATIVE: "Native",
};

/** "Native" for NATIVE; anything else (such as "B2") as written. */
export function languageLevelLabel(level: string | null | undefined): string {
  const value = (level ?? "").trim();
  return LANGUAGE_LEVEL_LABELS[value as keyof typeof LANGUAGE_LEVEL_LABELS] ?? value;
}
