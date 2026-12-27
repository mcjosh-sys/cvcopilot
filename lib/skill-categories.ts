/**
 * Skill categories, as stored in `Skill.category`. The editor lets the user
 * pick one per skill, and the templates group skills by them.
 */

export const SKILL_CATEGORIES = ["TECHNICAL", "SOFT", "OTHER"] as const;

export type SkillCategoryId = (typeof SKILL_CATEGORIES)[number];

/** The choices in the editor's picker, for one skill. */
export const SKILL_CATEGORY_LABELS: Record<SkillCategoryId, string> = {
  TECHNICAL: "Technical",
  SOFT: "Soft skill",
  OTHER: "Other",
};

/** The heading over each group on a resume. */
export const SKILL_GROUP_HEADINGS: Record<SkillCategoryId, string> = {
  TECHNICAL: "Technical",
  SOFT: "Soft skills",
  OTHER: "Other",
};

/** A skill's category. Missing or unknown counts as technical, the column default. */
export function skillCategory(value: unknown): SkillCategoryId {
  return SKILL_CATEGORIES.includes(value as SkillCategoryId) ? (value as SkillCategoryId) : "TECHNICAL";
}

export type SkillGroup<T> = {
  category: SkillCategoryId;
  /** Null when the resume has only one category: then it shows as one plain list. */
  heading: string | null;
  skills: T[];
};

/**
 * Skills grouped by category, in the order technical, soft, other, keeping
 * their order within each group. Empty groups are left out.
 */
export function skillGroups<T extends { category?: string | null }>(skills: readonly T[]): SkillGroup<T>[] {
  const groups = SKILL_CATEGORIES.map((category) => ({
    category,
    heading: SKILL_GROUP_HEADINGS[category] as string | null,
    skills: skills.filter((skill) => skillCategory(skill.category) === category),
  })).filter((group) => group.skills.length > 0);
  if (groups.length === 1) groups[0].heading = null;
  return groups;
}

const sameSkill = (name: unknown) => (typeof name === "string" ? name.trim().toLowerCase() : "");

/**
 * Categories for skills the AI sent back. A skill the resume already had
 * (same name, ignoring case and outer spaces) keeps the category it had, so a
 * rewrite doesn't undo the user's choice. A new or renamed skill gets the AI's
 * category if it is one of ours, otherwise technical; a value the database
 * doesn't know would make the save fail.
 */
export function keepSkillCategories<T extends { name?: string | null; category?: string | null }>(
  before: readonly { name?: string | null; category?: string | null }[],
  after: readonly T[],
): (T & { category: SkillCategoryId })[] {
  const known = new Map(before.map((skill) => [sameSkill(skill.name), skill.category]));
  return after.map((skill) => {
    const key = sameSkill(skill.name);
    return { ...skill, category: skillCategory(known.has(key) ? known.get(key) : skill.category) };
  });
}
