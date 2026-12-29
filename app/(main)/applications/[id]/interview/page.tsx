import { PageWrapper } from "@/components/page-wrapper";
import { getAIUsageSummary } from "@/features/ai/actions/usage.action";
import { getInterviewPrep } from "@/features/interview-prep/actions/interview-prep.actions";
import { InterviewPrepView } from "@/features/interview-prep/components/interview-prep-view";
import { isAppError } from "@/lib/errors";
import { notFound } from "next/navigation";

export const metadata = { title: "Interview prep" };

async function loadPrep(id: string) {
  try {
    return await getInterviewPrep(id);
  } catch (error) {
    // Someone else's job, or one that was deleted.
    if (isAppError(error) && error.data?.status === 404) notFound();
    throw error;
  }
}

export default async function InterviewPrepPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [details, usage] = await Promise.all([loadPrep(id), getAIUsageSummary()]);

  return (
    <PageWrapper>
      <InterviewPrepView
        details={details}
        usage={usage.find((item) => item.feature === "INTERVIEW_PREP") ?? null}
      />
    </PageWrapper>
  );
}
