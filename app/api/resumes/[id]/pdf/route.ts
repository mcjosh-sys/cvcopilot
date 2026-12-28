import { createElement } from "react";
import { ResumeTemplateRenderer } from "@/features/editor/components/resume-template-renderer";
import { parseResumeToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import { getTemplateById } from "@/features/editor/resource/templates";
import { getResume } from "@/features/resume/actions/resume.actions";
import { isRateLimitError } from "@/lib/errors";
import { attachmentDisposition, resumePdfFilename } from "@/lib/filename";
import { printableHtml } from "@/lib/pdf";
import { enforceRateLimit } from "@/lib/rate-limit";
import { handleRouteError } from "@/lib/utils";
import { getUserId } from "@/server/action";
import { generatePdf } from "@/server/action/pdf.action";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    // Each PDF starts a browser, so downloads are limited per user.
    await enforceRateLimit("pdf", await getUserId());

    const resume = await getResume(id);

    if (!resume) {
      return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    }


    const resumeData = parseResumeToTemplateResume(resume);
    const templateData = getTemplateById(resume.template);
    const html = await printableHtml(
      createElement(
        "div",
        { className: "resume-preview-container" },
        createElement(ResumeTemplateRenderer, {
          template: templateData,
          colorHex: resume.colorHex,
          data: resumeData,
        }),
      ),
    );

    const blob = await generatePdf(html, templateData.noMargins ? "none" : "resume");

    const headers = new Headers();
    headers.set("Content-Type", "application/pdf");
    headers.set("Content-Disposition", attachmentDisposition(resumePdfFilename(resume)));
    return new NextResponse(blob, { headers });
  } catch (error) {
    if (isRateLimitError(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: 429, headers: { "Retry-After": String(error.retryAfter) } },
      );
    }
    return handleRouteError(error);
  }
}
