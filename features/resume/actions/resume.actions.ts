"use server";
import { prisma } from "@/lib/db";
import { AppError, UpgradeRequiredError } from "@/lib/errors";
import { BorderStyle, Prisma } from "@/lib/generated/prisma";
import {
  FREE_BORDER_STYLE,
  FREE_COLOR,
  FREE_TEMPLATES,
} from "@/lib/plans";
import {
  checkResumeLimit,
  getUserPlan,
} from "@/lib/subscription";
import { isHexColor } from "@/lib/validation";
import { getUserId } from "@/server/action";
import { deletePhoto, uploadPhoto } from "@/server/images";
import { RESUME_LISTS } from "@/features/resume/helpers/resume-lists";
import {
  CHILD_LISTS,
  changedLists,
  listsOf,
  rowsToStore,
  type ChildRows,
} from "@/features/resume/helpers/child-rows";
import { COPY_SOURCE, writeResumeCopy } from "@/features/resume/helpers/copy-resume";
import { listModel } from "@/features/resume/helpers/list-models";
import { scoreResume } from "@/features/resume/helpers/score-resume";

export type RawResume = {
  id?: string;
  photo?: File | null;
  photoUrl?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  jobDescription?: string | null;
  atsScore?: number | null;
  colorHex?: string;
  borderStyle?: BorderStyle;
  template?: string;
  title?: string | null;
  summary?: string | null;
  jobTitle?: string[];
  city?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  workExperiences?: Prisma.WorkExperienceCreateManyResumeInput[];
  educations?: Prisma.EducationCreateManyResumeInput[];
  otherFields?: Prisma.OtherFieldCreateManyResumeInput[];
  sections?: Prisma.SectionCreateManyResumeInput[];
  links?: Prisma.LinkCreateManyResumeInput[];
  skills?: Prisma.SkillCreateManyResumeInput[];
  projects?: Prisma.ProjectCreateManyResumeInput[];
  certifications?: Prisma.CertificationCreateManyResumeInput[];
  awards?: Prisma.AwardCreateManyResumeInput[];
  languages?: Prisma.LanguageCreateManyResumeInput[];
  updatedAt?: Date;
  createdAt?: Date;
};

/** A resume `userId` owns, with its lists. Deleted resumes count as not found. */
function findOwnedResume(userId: string, id: string) {
  return prisma.resume.findUnique({
    where: { id, userId, isDeleted: false },
    include: RESUME_LISTS,
  });
}

type StoredResume = NonNullable<Awaited<ReturnType<typeof findOwnedResume>>>;

/** A resume the user owns. Deleted resumes count as not found. */
export async function getResume(id: string) {
  return findOwnedResume(await getUserId(), id);
}

/**
 * The resume columns a client may set. Everything else (owner, photo URL,
 * score, deletion flag, timestamps) is decided here on the server.
 */
const CLIENT_FIELDS = [
  "title",
  "firstName",
  "lastName",
  "jobTitle",
  "summary",
  "city",
  "country",
  "phone",
  "email",
  "jobDescription",
  "template",
  "colorHex",
  "borderStyle",
] as const satisfies readonly (keyof RawResume)[];

type ClientFields = Pick<RawResume, (typeof CLIENT_FIELDS)[number]>;

function pickClientFields(data: RawResume): ClientFields {
  const picked: ClientFields = {};
  for (const key of CLIENT_FIELDS) {
    if (data[key] !== undefined) (picked as Record<string, unknown>)[key] = data[key];
  }
  return picked;
}

/** Stores a new resume. Only saveResume calls this, after its checks. */
async function insertResume(
  userId: string,
  data: RawResume,
  photoUrl: string | null | undefined,
) {
  const {
    workExperiences,
    educations,
    otherFields,
    links,
    skills,
    sections,
    projects,
    certifications,
    awards,
    languages,
  } = data;

  return await prisma.resume.create({
    data: {
      ...pickClientFields(data),
      photoUrl,
      atsScore: scoreResume({ ...data, photoUrl }),
      userId,
      workExperiences: {
        create: workExperiences,
      },
      educations: {
        create: educations,
      },
      otherFields: {
        create: otherFields,
      },
      links: {
        create: links?.filter((link) => link.name && link.url) as any,
      },
      sections: {
        create: sections ?? [],
      },
      skills: {
        create: skills ?? [],
      },
      projects: {
        create: projects ?? [],
      },
      certifications: {
        create: certifications ?? [],
      },
      awards: {
        create: awards ?? [],
      },
      languages: {
        create: languages ?? [],
      },
    },
  });
}

/**
 * Overwrites a resume the user owns. Only saveResume calls this, after its
 * checks. `photoUrl` undefined leaves the stored photo as it is.
 *
 * Only the lists that differ from `stored` are rewritten. If the resume was
 * saved somewhere else in the meantime, it compares again with what is stored
 * now. If it was deleted, the save fails, so a late save can't attach a photo
 * to it.
 */
async function overwriteResume(
  userId: string,
  data: RawResume,
  photoUrl: string | null | undefined,
  stored: StoredResume,
) {
  const rows = rowsToStore(data);
  for (let attempt = 1; ; attempt++) {
    const saved = await writeChanges(userId, data, rows, photoUrl, stored);
    if (saved) return saved;

    const current = await findOwnedResume(userId, stored.id);
    if (!current) throw new AppError("Resume not found", { status: 404 });
    if (attempt === 2) {
      throw new AppError("This resume was saved somewhere else at the same time. Try again.", {
        status: 409,
      });
    }
    stored = current;
  }
}

/**
 * One try at saving, in a transaction. Writes nothing and returns null when
 * the resume is no longer the version `stored` describes.
 */
async function writeChanges(
  userId: string,
  data: RawResume,
  rows: ChildRows,
  photoUrl: string | null | undefined,
  stored: StoredResume,
) {
  const changed = changedLists(listsOf(stored), rows);
  const lists = CHILD_LISTS.filter((list) => changed.has(list));

  return prisma.$transaction(
    async (tx) => {
      // An unchanged updatedAt means nothing was saved since `stored` was
      // read. The update also locks the resume row, so a save from another
      // tab waits here until this one is done, then sees the new updatedAt.
      const { count } = await tx.resume.updateMany({
        where: { id: stored.id, userId, isDeleted: false, updatedAt: stored.updatedAt },
        data: {
          ...pickClientFields(data),
          photoUrl,
          atsScore: scoreResume({
            ...data,
            photoUrl: photoUrl === undefined ? stored.photoUrl : photoUrl,
          }),
        },
      });
      if (count === 0) return null;

      // Delete back to front, so sections go before the other fields they
      // point at, and create front to back.
      for (const list of [...lists].reverse()) {
        await listModel(tx, list).deleteMany({ where: { resumeId: stored.id } });
      }
      for (const list of lists) {
        if (rows[list].length === 0) continue;
        await listModel(tx, list).createMany({
          data: rows[list].map((row) => ({ ...row, resumeId: stored.id })),
        });
      }

      return tx.resume.findUniqueOrThrow({ where: { id: stored.id } });
    },
    { maxWait: 5_000, timeout: 15_000 },
  );
}

/**
 * Deletes a photo no resume shows any more. A duplicate shares its source's
 * photo, so the file stays while any resume that isn't deleted points at it.
 */
async function releasePhoto(url: string | null | undefined) {
  if (!url) return;
  const stillUsed = await prisma.resume.count({ where: { photoUrl: url, isDeleted: false } });
  if (stillUsed > 0) return;
  try {
    await deletePhoto(url);
  } catch (error) {
    // The resume change is already saved; a leftover file is not worth failing over.
    console.error("[resume] Could not delete a photo", error);
  }
}

/** A plan limit stops the action; the message is safe to show the user. */
export type ResumeCreationResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

async function resumeLimitError(userId: string): Promise<string | null> {
  try {
    await checkResumeLimit(userId);
    return null;
  } catch (error) {
    if (error instanceof UpgradeRequiredError) return error.message;
    throw error;
  }
}

/** Starts a blank resume from the dashboard. */
export async function createResume(input: {
  title: string;
  description?: string;
}): Promise<ResumeCreationResult> {
  const userId = await getUserId();

  const title = typeof input?.title === "string" ? input.title.trim().slice(0, 120) : "";
  if (!title) throw new AppError("A title is required", { status: 400 });
  const description =
    typeof input?.description === "string"
      ? input.description.trim().slice(0, 500) || undefined
      : undefined;

  const limitError = await resumeLimitError(userId);
  if (limitError) return { ok: false, error: limitError };

  const resume = await prisma.resume.create({
    data: { userId, title, description, atsScore: scoreResume({ title }) },
    select: { id: true },
  });
  return { ok: true, id: resume.id };
}

export async function getUserResumes(limit?: number) {
  const userId = await getUserId();
  return prisma.resume.findMany({
    where: { userId, isDeleted: false },
    orderBy: { updatedAt: "desc" },
    ...(limit ? { take: limit } : {}),
    select: {
      id: true,
      title: true,
      description: true,
      template: true,
      photoUrl: true,
      firstName: true,
      lastName: true,
      updatedAt: true,
      createdAt: true,
      atsScore: true,
    },
  });
}

/** What deleting a resume would touch, for the confirm dialog. */
export type ResumeDeleteInfo = {
  /** Jobs on the board that use the resume. */
  jobCount: number;
  /** The user's other resumes, most recently edited first. */
  otherResumes: { id: string; title: string }[];
};

export async function getResumeDeleteInfo(id: string): Promise<ResumeDeleteInfo> {
  const userId = await getUserId();
  const [jobCount, others] = await Promise.all([
    prisma.jobApplication.count({ where: { userId, resumeId: id } }),
    prisma.resume.findMany({
      where: { userId, isDeleted: false, id: { not: id } },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: { id: true, title: true },
    }),
  ]);
  return {
    jobCount,
    otherResumes: others.map((r) => ({ id: r.id, title: r.title || "Untitled resume" })),
  };
}

/**
 * Every job needs a resume, so a resume jobs use is only deleted once they
 * move to another one. A job added since the dialog opened refuses the delete
 * rather than being left without one.
 */
export type ResumeDeleteResult =
  | { ok: true }
  /** Not the user's, or already deleted (from another tab, say). */
  | { ok: false; code: "NOT_FOUND" }
  | { ok: false; code: "RESUME_IN_USE"; jobCount: number }
  | { ok: false; code: "MOVE_TARGET_GONE"; error: string };

/**
 * Removes a resume from the user's list, along with its photo. `moveJobsTo`
 * is the resume its jobs use from now on.
 */
export async function deleteResume(
  id: string,
  options?: { moveJobsTo?: string },
): Promise<ResumeDeleteResult> {
  const userId = await getUserId();
  const moveJobsTo = typeof options?.moveJobsTo === "string" ? options.moveJobsTo : "";

  const outcome = await prisma.$transaction(
    async (tx) => {
      const resume = await tx.resume.findUnique({
        where: { id, userId, isDeleted: false },
        select: { photoUrl: true },
      });
      if (!resume) return { ok: false, code: "NOT_FOUND" } as const;

      if (moveJobsTo) {
        const target =
          moveJobsTo !== id &&
          (await tx.resume.findUnique({
            where: { id: moveJobsTo, userId, isDeleted: false },
            select: { id: true },
          }));
        if (!target) {
          return {
            ok: false,
            code: "MOVE_TARGET_GONE",
            error: "The resume you chose for its jobs isn't available any more. Choose another one.",
          } as const;
        }
        await tx.jobApplication.updateMany({
          where: { userId, resumeId: id },
          data: { resumeId: moveJobsTo },
        });
      } else {
        const jobCount = await tx.jobApplication.count({ where: { userId, resumeId: id } });
        if (jobCount > 0) return { ok: false, code: "RESUME_IN_USE", jobCount } as const;
      }

      // Saves stop once a resume is deleted, so this is its last photo.
      await tx.resume.update({
        where: { id, userId },
        data: { isDeleted: true, photoUrl: null },
      });
      return { ok: true, photoUrl: resume.photoUrl } as const;
    },
    { maxWait: 5_000, timeout: 15_000 },
  );

  if (!outcome.ok) return outcome;
  await releasePhoto(outcome.photoUrl);
  return { ok: true };
}

export async function cloneResume(id: string): Promise<ResumeCreationResult> {
  const userId = await getUserId();

  const source = await prisma.resume.findUnique({
    where: { id, userId, isDeleted: false },
    include: COPY_SOURCE,
  });
  if (!source) throw new AppError("Resume not found", { status: 404 });

  const limitError = await resumeLimitError(userId);
  if (limitError) return { ok: false, error: limitError };

  const clone = await prisma.$transaction(
    (tx) =>
      writeResumeCopy(tx, userId, source, {
        title: `Copy of ${source.title ?? "Untitled Resume"}`,
      }),
    { maxWait: 5_000, timeout: 15_000 },
  );
  return { ok: true, id: clone.id };
}

export async function renameResume(id: string, title: string) {
  const userId = await getUserId();
  // Same rules as createResume.
  const cleanTitle = typeof title === "string" ? title.trim().slice(0, 120) : "";
  if (!cleanTitle) throw new AppError("A title is required", { status: 400 });
  return prisma.resume.update({
    where: { id, userId },
    data: { title: cleanTitle },
  });
}

export async function saveResume(data: RawResume) {
  const { id, photo: sentPhoto, ...rest } = data;
  let photo = sentPhoto;
  const userId = await getUserId();
  if (!userId) throw new AppError("Unauthorized", { status: 401 });

  const existing = id ? await getResume(id) : null;

  if (id && !existing) {
    throw new AppError("Resume not found", { status: 404 });
  }

  // ── Plan gates (creation only) ──────────────────────────────────────────────
  if (!id) {
    await checkResumeLimit(userId);
  }

  // ── Cosmetic gates (creation + updates) ─────────────────────────────────────
  const plan = await getUserPlan(userId);
  if (plan === "FREE") {
    // Block Pro-only templates
    if (
      rest.template &&
      !FREE_TEMPLATES.includes(rest.template as (typeof FREE_TEMPLATES)[number])
    ) {
      throw new UpgradeRequiredError(
        `The "${rest.template}" template requires a Pro plan.`,
        { feature: "templates", requiredPlan: "PRO" },
      );
    }
    // Lock colour to default
    if (rest.colorHex && rest.colorHex !== FREE_COLOR) {
      rest.colorHex = FREE_COLOR;
    }
    // Lock border style to Squircle
    if (rest.borderStyle && rest.borderStyle !== FREE_BORDER_STYLE) {
      rest.borderStyle = BorderStyle[FREE_BORDER_STYLE as keyof typeof BorderStyle];
    }
    // No free template shows a photo, so don't upload one (removing is fine)
    if (photo instanceof File) {
      photo = undefined;
    }
  }

  // The colour is written into a <style> tag when the resume renders.
  if (rest.colorHex && rest.colorHex !== FREE_COLOR && !isHexColor(rest.colorHex)) {
    rest.colorHex = FREE_COLOR;
  }

  // ── Photo handling ──────────────────────────────────────────────────────────
  // The photo URL is only ever set here, from an upload. A URL sent by the
  // client is ignored: it could point at someone else's file, which would then
  // be deleted when this resume's photo is replaced.
  let photoUrl: string | null | undefined; // undefined: leave it as it is
  if (photo instanceof File) {
    photoUrl = await uploadPhoto(photo);
  } else if (photo === null) {
    photoUrl = null;
  }

  let saved;
  try {
    saved = existing
      ? await overwriteResume(userId, rest, photoUrl, existing)
      : await insertResume(userId, rest, photoUrl ?? null);
  } catch (error) {
    // Nothing points at the new upload (the resume may have been deleted
    // meanwhile), so don't leave the file behind.
    await releasePhoto(photoUrl);
    throw error;
  }

  // Delete the old photo only once the resume no longer points at it.
  if (photoUrl !== undefined && existing?.photoUrl && existing.photoUrl !== photoUrl) {
    await releasePhoto(existing.photoUrl);
  }

  return saved;
}
