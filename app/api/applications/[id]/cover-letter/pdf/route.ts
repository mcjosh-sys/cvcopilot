import { createElement } from "react";
import { LetterDocument, letterDate } from "@/features/cover-letter/components/letter-document";
import { parseResumeToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import { getTemplateById } from "@/features/editor/resource/templates";
import { getResume } from "@/features/resume/actions/resume.actions";
import { prisma } from "@/lib/db";
import { isRateLimitError } from "@/lib/errors";
import { attachmentDisposition, coverLetterPdfFilename } from "@/lib/filename";
import { printableHtml } from "@/lib/pdf";
import { enforceRateLimit } from "@/lib/rate-limit";
import { handleRouteError } from "@/lib/utils";
import { getUserId } from "@/server/action";
import { generatePdf } from "@/server/action/pdf.action";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * The date to print: the viewer's own day ("YYYY-MM-DD" in `?date=`) when it
 * reads as a real date, so the PDF matches the preview, else the server's.
 */
function printedDate(param: string | null): string {
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param)) {
    // Noon UTC is the same day in every server time zone; "2026-02-31" rolls
    // over to March and is refused.
    const day = new Date(`${param}T12:00:00Z`);
    if (!Number.isNaN(day.getTime()) && day.toISOString().startsWith(param)) return letterDate(day);
  }
  return letterDate();
}

/**
 * A job's cover letter as a PDF, in the look of the resume linked to the job:
 * its template, colour and header. The company and role are the job's.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const userId = await getUserId();

    await enforceRateLimit("pdf", userId);

    const job = await prisma.jobApplication.findFirst({
      where: { id, userId },
      select: {
        company: true,
        role: true,
        resumeId: true,
        coverLetter: { select: { recipient: true, body: true } },
      },
    });
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    const resume = job.resumeId ? await getResume(job.resumeId) : null;
    if (!resume) {
      return NextResponse.json(
        { error: "Link a resume to this job first. The letter uses its design and header." },
        { status: 404 },
      );
    }
    if (!job.coverLetter?.body.trim()) {
      return NextResponse.json(
        { error: "There's no letter to download yet. Write it first." },
        { status: 404 },
      );
    }
    const letter = { company: job.company, role: job.role, ...job.coverLetter };

    const html = await printableHtml(
      createElement(
        "div",
        { className: "resume-preview-container" },
        createElement(LetterDocument, {
          template: getTemplateById(resume.template),
          colorHex: resume.colorHex,
          header: parseResumeToTemplateResume(resume),
          letter,
          date: printedDate(new URL(req.url).searchParams.get("date")),
        }),
      ),
    );
    const blob = await generatePdf(html, "letter");

    const headers = new Headers();
    headers.set("Content-Type", "application/pdf");
    headers.set("Content-Disposition", attachmentDisposition(coverLetterPdfFilename(resume, job.company)));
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
