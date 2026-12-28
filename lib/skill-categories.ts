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
