import type { TemplateResume } from "@/features/editor/components/templates/shared";
import type { Prisma } from "@/lib/generated/prisma";

/** What a letter prints from the resume: the name, job titles and contact line. */
export type LetterHeader = Pick<
  TemplateResume,
  "firstName" | "lastName" | "jobTitle" | "email" | "phone" | "city" | "country" | "links"
>;

/** The resume a letter takes its look from: its template, colour and header. */
export type LetterResume = {
  id: string;
  title: string;
  template: string;
  colorHex: string;
  header: LetterHeader;
};

/** The resume columns a letter's look needs, and nothing else. */
export const LETTER_RESUME_SELECT = {
  id: true,
  title: true,
  template: true,
  colorHex: true,
  firstName: true,
  lastName: true,
  jobTitle: true,
  email: true,
  phone: true,
  city: true,
  country: true,
  links: { select: { name: true, url: true } },
} satisfies Prisma.ResumeSelect;

type LetterResumeRow = Prisma.ResumeGetPayload<{ select: typeof LETTER_RESUME_SELECT }>;

/**
 * The resume's look as the letter's PDF prints it. The header is mapped the
 * way the editor's header step maps it (parseResume, then
 * stepsToTemplateResume), so the page's preview and the PDF agree.
 */
export function toLetterResume(row: LetterResumeRow): LetterResume {
  return {
    id: row.id,
    title: row.title || "Untitled resume",
    template: row.template,
    colorHex: row.colorHex,
    header: {
      firstName: row.firstName ?? "",
      lastName: row.lastName ?? "",
      jobTitle: row.jobTitle ?? [],
      email: row.email ?? "",
      phone: row.phone ?? "",
      city: row.city ?? "",
      country: row.country ?? "",
      links: row.links.map((link) => ({ name: link.name ?? "", url: link.url ?? "" })),
    },
  };
}
