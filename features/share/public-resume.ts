import "server-only";

import { createElement } from "react";
import { ResumeTemplateRenderer } from "@/features/editor/components/resume-template-renderer";
import { parseResumeToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import { getTemplateById } from "@/features/editor/resource/templates";
import type { RawResume } from "@/features/resume/actions/resume.actions";
import { RESUME_LISTS } from "@/features/resume/helpers/resume-lists";
import { prisma } from "@/lib/db";
import { runWithDom } from "@/lib/dom";
import type { Prisma } from "@/lib/generated/prisma";
import { isShareSlug } from "./share-slug";

/**
 * The resume columns a shared page may print, and nothing else: never the
 * owner, the job description, the score, the resume's own title or its
 * cover letter. Phone and email are dropped later when the owner hides them.
 */
const PUBLIC_RESUME_SELECT = {
  firstName: true,
  lastName: true,
  jobTitle: true,
  city: true,
  country: true,
  phone: true,
  email: true,
  photoUrl: true,
  summary: true,
  template: true,
  colorHex: true,
  ...RESUME_LISTS,
} satisfies Prisma.ResumeSelect;

type PublicResume = Prisma.ResumeGetPayload<{ select: typeof PUBLIC_RESUME_SELECT }>;

export type SharedResume = {
  share: { id: string; userId: string; slug: string };
  /** The resume as the page prints it, contact details already dropped if hidden. */
  resume: PublicResume;
};

/**
 * The resume behind a share link, or null. Unknown, turned off, replaced and
 * deleted links all come back null, so the page can't tell them apart.
 */
export async function findSharedResume(slug: string): Promise<SharedResume | null> {
  if (!isShareSlug(slug)) return null;
  const found = await prisma.resumeShare.findUnique({
    where: { slug },
    select: {
      id: true,
      userId: true,
      slug: true,
      enabled: true,
      hideContact: true,
      resume: { select: { isDeleted: true, ...PUBLIC_RESUME_SELECT } },
    },
  });
  if (!found || !found.enabled || found.resume.isDeleted) return null;

  const resume: PublicResume & { isDeleted?: boolean } = { ...found.resume };
  delete resume.isDeleted;
  return {
    share: { id: found.id, userId: found.userId, slug: found.slug },
    resume: found.hideContact ? { ...resume, phone: null, email: null } : resume,
  };
}

/** The shared resume in its template, ready to render or print. */
export function sharedResumeElement(resume: PublicResume) {
  return createElement(
    "div",
    { className: "resume-preview-container" },
    createElement(ResumeTemplateRenderer, {
      template: getTemplateById(resume.template),
      colorHex: resume.colorHex,
      data: parseResumeToTemplateResume(resume as unknown as RawResume),
    }),
  );
}

/**
 * The shared resume as an HTML string, rendered here on the server. The page
 * sends only this markup to the browser, never the resume's fields, and the
 * rich text in it is sanitized (which needs the DOM `runWithDom` sets up).
 */
export async function sharedResumeHtml(resume: PublicResume): Promise<string> {
  const { renderToString } = await import("react-dom/server");
  const element = sharedResumeElement(resume);
  return runWithDom(() => renderToString(element));
}

/** "Ada Okafor", or "" when the resume has no name. */
export function sharedName(resume: Pick<PublicResume, "firstName" | "lastName">): string {
  return [resume.firstName, resume.lastName].map((part) => part?.trim()).filter(Boolean).join(" ");
}
