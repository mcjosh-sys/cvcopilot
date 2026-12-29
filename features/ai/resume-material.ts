/** Keys that hold bookkeeping, never anything the AI could cite. */
const NOT_MATERIAL =
  /^(id|resumeId|userId|order|enabled|icon|level|category|createdAt|updatedAt|date)$|Date$/;

/**
 * Whether the resume, as the AI sees it, says anything to write from: some
 * text in a shown section. Ids, dates, levels and skill categories alone don't
 * count, and neither does an empty rich-text paragraph. The cover letter and
 * interview prep refuse a resume without it before any credit is used: with
 * nothing to cite, the AI writes about the gaps instead.
 */
export function resumeHasMaterial(resume: { content: unknown }[]): boolean {
  const hasText = (value: unknown, key = ""): boolean => {
    if (NOT_MATERIAL.test(key)) return false;
    if (typeof value === "string") {
      return value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").trim() !== "";
    }
    if (Array.isArray(value)) return value.some((item) => hasText(item));
    if (value && typeof value === "object") {
      return Object.entries(value).some(([k, v]) => hasText(v, k));
    }
    return false;
  };
  return resume.some((section) => hasText(section.content));
}
