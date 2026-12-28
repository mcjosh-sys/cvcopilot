import "server-only";

import { prisma } from "@/lib/db";
import { isRateLimitError } from "@/lib/errors";
import { enforceRateLimit } from "@/lib/rate-limit";

/** Crawlers, link previews (WhatsApp's included) and scripts don't count as views. */
const NOT_A_PERSON =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|slack|discord|twitter|linkedin|skype|embedly|vercel|curl|wget|python|httpclient|okhttp|axios|node-fetch|headless|lighthouse/i;

/**
 * The visitor's IP as Vercel saw it: `x-real-ip`, else the first entry of
 * `x-forwarded-for` (the one Vercel added). Entries further along could be
 * anything the client sent.
 */
export function visitorIp(headers: Headers): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

/**
 * Counts a view of a shared resume, unless it's the owner, something that
 * isn't a person, or a visitor already counted on this link this clock hour.
 * Resolves to whether it counted.
 */
export async function countShareView(
  share: { id: string; userId: string; slug: string },
  visit: { headers: Headers; viewerId: string | null },
): Promise<boolean> {
  if (visit.viewerId === share.userId) return false;
  const agent = visit.headers.get("user-agent") ?? "";
  if (!agent || NOT_A_PERSON.test(agent)) return false;

  try {
    // By slug, so a new link starts counting afresh.
    await enforceRateLimit("shareView", `${share.slug}:${visitorIp(visit.headers) ?? "unknown"}`);
  } catch (error) {
    if (isRateLimitError(error)) return false;
    throw error;
  }
  await prisma.resumeShare.update({
    where: { id: share.id },
    data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
  });
  return true;
}
