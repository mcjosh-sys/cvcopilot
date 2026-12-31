import type { RawResume } from "@/features/resume/actions/resume.actions";
import type { Prisma } from "@/lib/generated/prisma";
import { CHILD_LISTS, copyRows, listsOf } from "./child-rows";
import { listModel } from "./list-models";
import { RESUME_LISTS } from "./resume-lists";
import { scoreResume } from "./score-resume";

/** What a copy reads from its source: the lists. Cover letters belong to jobs, so they aren't copied. */
export const COPY_SOURCE = { ...RESUME_LISTS } satisfies Prisma.ResumeInclude;

/** A stored resume as COPY_SOURCE loads it. */
export type CopySource = Prisma.ResumeGetPayload<{ include: typeof COPY_SOURCE }>;

/**
 * Writes a copy of `source` for `userId` inside the transaction: the resume
 * row and its lists, with ids of their own. Duplicate and
 * "Make a resume for this job" both copy this way; the caller checks the
 * owner and the plan limit.
 */
export async function writeResumeCopy(
  tx: Prisma.TransactionClient,
  userId: string,
  source: CopySource,
  {
    title,
    jobDescription = source.jobDescription,
  }: {
    title: string;
    jobDescription?: string | null;
  },
): Promise<{ id: string }> {
  const rows = copyRows(listsOf(source));
  // The score counts the job description, so a copy with another one is scored again.
  const atsScore =
    jobDescription === source.jobDescription
      ? source.atsScore
      : scoreResume({ ...(source as unknown as RawResume), jobDescription });

  const created = await tx.resume.create({
    select: { id: true },
    data: {
      userId,
      title,
      description: source.description,
      template: source.template,
      colorHex: source.colorHex,
      borderStyle: source.borderStyle,
      atsScore,
      photoUrl: source.photoUrl,
      firstName: source.firstName,
      lastName: source.lastName,
      jobTitle: source.jobTitle,
      summary: source.summary,
      city: source.city,
      country: source.country,
      phone: source.phone,
      email: source.email,
      jobDescription,
    },
  });
  // In CHILD_LISTS order, so the other fields exist before the sections
  // that point at them.
  for (const list of CHILD_LISTS) {
    if (rows[list].length === 0) continue;
    await listModel(tx, list).createMany({
      data: rows[list].map((row) => ({ ...row, resumeId: created.id })),
    });
  }
  return created;
}
