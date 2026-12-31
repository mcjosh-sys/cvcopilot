import { PageWrapper } from "@/components/page-wrapper";
import { getAIUsageSummary } from "@/features/ai/actions/usage.action";
import { getCoverLetter } from "@/features/cover-letter/actions/cover-letter.actions";
import { CoverLetterPageView } from "@/features/cover-letter/components/cover-letter-page";
import { isAppError } from "@/lib/errors";
import { notFound } from "next/navigation";

export const metadata = { title: "Cover letter" };

async function loadLetter(id: string) {
  try {
    return await getCoverLetter(id);
  } catch (error) {
    // Someone else's job, or one that was deleted.
    if (isAppError(error) && error.data?.status === 404) notFound();
    throw error;
  }
}

export default async function CoverLetterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [details, usage] = await Promise.all([loadLetter(id), getAIUsageSummary()]);

  return (
    <PageWrapper>
      <CoverLetterPageView
        // A different job starts from its own letter.
        key={details.jobId}
        details={details}
        usage={usage.find((item) => item.feature === "COVER_LETTER") ?? null}
      />
    </PageWrapper>
  );
}
