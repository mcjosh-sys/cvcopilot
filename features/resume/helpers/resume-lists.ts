import type { Prisma } from "@/lib/generated/prisma";

/** The lists a resume is loaded with. Lists the user orders come back in that order. */
export const RESUME_LISTS = {
  workExperiences: true,
  educations: true,
  otherFields: {
    orderBy: { order: "asc" },
  },
  sections: {
    orderBy: { order: "asc" },
  },
  links: true,
  skills: true,
  projects: {
    orderBy: { order: "asc" },
  },
  certifications: {
    orderBy: { order: "asc" },
  },
  awards: {
    orderBy: { order: "asc" },
  },
  languages: {
    orderBy: { order: "asc" },
  },
} satisfies Prisma.ResumeInclude;
