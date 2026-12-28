import { resumeDocxBuffer } from "@/features/resume-docx/build-docx";
import { parseResumeToTemplateResume } from "@/features/editor/helpers/resume-helpers";
import { getResume } from "@/features/resume/actions/resume.actions";
import { isRateLimitError } from "@/lib/errors";
import { attachmentDisposition, resumeDocxFilename } from "@/lib/filename";
import { enforceRateLimit } from "@/lib/rate-limit";
import { handleRouteError } from "@/lib/utils";
import { getUserId } from "@/server/action";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * The owner's resume as a Word file, in one plain layout that ATS parsers
 * read well (`buildResumeDocx`), from what's saved.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    await enforceRateLimit("docx", await getUserId());

    // Only the owner's resumes, and never deleted ones.
    const resume = await getResume(id);
    if (!resume) {
      return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    }

    const buffer = await resumeDocxBuffer(parseResumeToTemplateResume(resume));

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": DOCX_TYPE,
        "Content-Disposition": attachmentDisposition(resumeDocxFilename(resume)),
      },
    });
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
