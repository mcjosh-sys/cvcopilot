import { findSharedResume, sharedResumeElement } from "@/features/share/public-resume";
import { visitorIp } from "@/features/share/share-views";
import { getTemplateById } from "@/features/editor/resource/templates";
import { isRateLimitError } from "@/lib/errors";
import { attachmentDisposition, resumePdfFilename } from "@/lib/filename";
import { printableHtml } from "@/lib/pdf";
import { enforceRateLimit } from "@/lib/rate-limit";
import { handleRouteError } from "@/lib/utils";
import { generatePdf } from "@/server/action/pdf.action";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Kept out of search results, like the page. */
const NO_INDEX = { "X-Robots-Tag": "noindex, nofollow" };

/** A shared resume as a PDF, for anyone with the link. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const shared = await findSharedResume(slug);
    if (!shared) {
      return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_INDEX });
    }

    // Each PDF starts a browser: limited per visitor, per link and overall.
    // The visitor's own limits go first, so one visitor's flood stops there
    // without using up the link's or everyone's.
    const ip = visitorIp(req.headers) ?? "unknown";
    await enforceRateLimit("sharePdfIp", ip);
    await enforceRateLimit("sharePdfVisitor", `${shared.share.slug}:${ip}`);
    await enforceRateLimit("sharePdfLink", shared.share.slug);
    await enforceRateLimit("sharePdfAll", "all");

    const html = await printableHtml(sharedResumeElement(shared.resume));
    const template = getTemplateById(shared.resume.template);
    const blob = await generatePdf(html, template.noMargins ? "none" : "resume");

    return new NextResponse(blob, {
      headers: {
        ...NO_INDEX,
        "Content-Type": "application/pdf",
        "Content-Disposition": attachmentDisposition(resumePdfFilename(shared.resume)),
      },
    });
  } catch (error) {
    if (isRateLimitError(error)) {
      return NextResponse.json(
        { error: "Too many downloads right now. Try again a little later." },
        { status: 429, headers: { ...NO_INDEX, "Retry-After": String(error.retryAfter) } },
      );
    }
    return handleRouteError(error);
  }
}
