"use server";

import { returnLimits } from "@/lib/action-result";
import { prisma } from "@/lib/db";
import { AppError, InputError } from "@/lib/errors";
import { Prisma } from "@/lib/generated/prisma";
import { getUserId } from "@/server/action";
import { newShareSlug } from "../share-slug";

/** A resume's share link as its owner sees it. */
export type ShareDetails = {
  slug: string;
  enabled: boolean;
  hideContact: boolean;
  viewCount: number;
  lastViewedAt: Date | null;
};

const SHARE_SELECT = {
  slug: true,
  enabled: true,
  hideContact: true,
  viewCount: true,
  lastViewedAt: true,
} as const;

/**
 * A new link starts with phone and email hidden: links get forwarded, so the
 * owner chooses to show them. Set here rather than by the column's default,
 * so it can change without a migration.
 */
const HIDE_CONTACT_AT_FIRST = true;

/** Tries before giving up on a slug collision, which 71 random bits make very unlikely. */
const SLUG_TRIES = 3;

function checkResumeId(id: unknown): string {
  if (typeof id !== "string" || !id) throw new AppError("Invalid resume", { status: 400 });
  return id;
}

function checkFlag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new InputError("Something went wrong. Reload the page and try again.");
  return value;
}

/** The resume's id, after checking the user owns it and it isn't deleted. */
async function ownedResumeId(userId: string, resumeId: unknown): Promise<string> {
  const resume = await prisma.resume.findUnique({
    where: { id: checkResumeId(resumeId), userId, isDeleted: false },
    select: { id: true },
  });
  if (!resume) throw new AppError("Resume not found", { status: 404 });
  return resume.id;
}

const isSlugTaken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002" &&
  JSON.stringify(error.meta ?? {}).includes("slug");

/** Runs a write that sets a new slug, with a fresh slug on each try. */
async function withNewSlug<T>(write: (slug: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write(newShareSlug());
    } catch (error) {
      if (!isSlugTaken(error) || attempt >= SLUG_TRIES) throw error;
    }
  }
}

/** The resume's share link, or null if it was never turned on. */
export async function getShare(resumeId: string): Promise<ShareDetails | null> {
  const userId = await getUserId();
  const id = await ownedResumeId(userId, resumeId);
  return prisma.resumeShare.findUnique({ where: { resumeId: id }, select: SHARE_SELECT });
}

/**
 * Turns the link on or off. The first time it's turned on, the link is made.
 * Off keeps the link and its views, so turning it on again brings back the
 * same address.
 */
export async function setShareEnabled(resumeId: string, enabled: boolean) {
  return returnLimits(async (): Promise<ShareDetails | null> => {
    const userId = await getUserId();
    const on = checkFlag(enabled);
    const id = await ownedResumeId(userId, resumeId);
    if (!on) {
      const { count } = await prisma.resumeShare.updateMany({
        where: { resumeId: id, userId },
        data: { enabled: false },
      });
      return count ? prisma.resumeShare.findUnique({ where: { resumeId: id }, select: SHARE_SELECT }) : null;
    }
    return withNewSlug((slug) =>
      prisma.resumeShare.upsert({
        where: { resumeId: id },
        create: { resumeId: id, userId, slug, hideContact: HIDE_CONTACT_AT_FIRST },
        update: { enabled: true },
        select: SHARE_SELECT,
      }),
    );
  });
}

/** Shows or hides phone and email on the shared page and its PDF. */
export async function setShareHideContact(resumeId: string, hideContact: boolean) {
  return returnLimits(async (): Promise<ShareDetails> => {
    const userId = await getUserId();
    const hide = checkFlag(hideContact);
    const id = await ownedResumeId(userId, resumeId);
    const { count } = await prisma.resumeShare.updateMany({
      where: { resumeId: id, userId },
      data: { hideContact: hide },
    });
    if (!count) throw new InputError("Turn the link on first.");
    return (await prisma.resumeShare.findUnique({ where: { resumeId: id }, select: SHARE_SELECT }))!;
  });
}

/**
 * Replaces the link with a new address, so the old one stops working, for
 * when it went somewhere it shouldn't. The link is on afterwards, and its
 * views start again from zero.
 */
export async function newShareLink(resumeId: string) {
  return returnLimits(async (): Promise<ShareDetails> => {
    const userId = await getUserId();
    const id = await ownedResumeId(userId, resumeId);
    return withNewSlug((slug) =>
      prisma.resumeShare.upsert({
        where: { resumeId: id },
        create: { resumeId: id, userId, slug, hideContact: HIDE_CONTACT_AT_FIRST },
        update: { slug, enabled: true, viewCount: 0, lastViewedAt: null },
        select: SHARE_SELECT,
      }),
    );
  });
}
