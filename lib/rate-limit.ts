import { prisma } from "@/lib/db";
import { RateLimitError } from "@/lib/errors";

/**
 * Short-term limits per user, on top of the monthly AI quotas. They stop
 * loops and bursts: retries after failed AI replies (which don't use up a
 * credit) and repeated PDF downloads, which each start a browser. Adding job
 * applications has no plan limit, so this one stops scripted floods.
 */
export const RATE_LIMITS = {
  pdf: { limit: 5, windowMs: 60_000 },
  // A Word file needs no browser, so it's cheaper than a PDF, but still CPU.
  docx: { limit: 10, windowMs: 60_000 },
  applications: { limit: 30, windowMs: 60_000 },
  bullets: { limit: 10, windowMs: 60_000 },
  rewrite: { limit: 5, windowMs: 60_000 },
  tailor: { limit: 5, windowMs: 60_000 },
  suggestions: { limit: 5, windowMs: 60_000 },
  import: { limit: 3, windowMs: 60_000 },
  coverLetter: { limit: 5, windowMs: 60_000 },
  interviewPrep: { limit: 5, windowMs: 60_000 },
  // Shared resumes are public, so their PDFs are limited per visitor IP, per
  // link and overall: each one starts a browser, and IPs are cheap to rotate.
  // A visitor gets a short burst across links (sharePdfIp) and a few copies
  // of one link an hour (sharePdfVisitor, keyed slug:ip), well under the
  // link's own hourly limit, so one visitor can't use that up.
  sharePdfIp: { limit: 10, windowMs: 60_000 },
  sharePdfVisitor: { limit: 5, windowMs: 60 * 60_000 },
  sharePdfLink: { limit: 20, windowMs: 60 * 60_000 },
  sharePdfAll: { limit: 60, windowMs: 60_000 },
  // A visitor's view of a link counts once per clock hour.
  shareView: { limit: 1, windowMs: 60 * 60_000 },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;

/** Windows older than this are deleted now and then. */
const KEEP_MS = 24 * 60 * 60 * 1000;
/** Share of calls that also delete old windows. */
const PRUNE_RATE = 0.02;

/**
 * Counts one request by this user (or, for the public share routes, this
 * visitor IP or link) against the named limit, in fixed windows
 * shared by every server instance (the `rate_limits` table). Throws
 * `RateLimitError` when the window is full.
 *
 * The limit check is part of the increment (`count < limit` in the update),
 * so parallel requests can't all slip through.
 */
export async function enforceRateLimit(
  name: RateLimitName,
  subject: string,
  now = new Date(),
): Promise<void> {
  const { limit, windowMs } = RATE_LIMITS[name];
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const key = `${name}:${subject}`;

  const increment = () =>
    prisma.rateLimit.updateMany({
      where: { key, windowStart, count: { lt: limit } },
      data: { count: { increment: 1 } },
    });

  let allowed = (await increment()).count === 1;
  if (!allowed) {
    // No row yet (first request in this window), or the window is full.
    const created = await prisma.rateLimit.createMany({
      data: [{ key, windowStart, count: 1 }],
      skipDuplicates: true,
    });
    // Another request may have created the row first: count against it.
    allowed = created.count === 1 || (await increment()).count === 1;
  }

  if (Math.random() < PRUNE_RATE) {
    await prisma.rateLimit
      .deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - KEEP_MS) } } })
      .catch((error) => console.error("[rate-limit] Could not delete old windows", error));
  }

  if (!allowed) {
    throw new RateLimitError((windowStart.getTime() + windowMs - now.getTime()) / 1000);
  }
}
