import { PageWrapper } from "@/components/page-wrapper";
import { getApplications } from "@/features/applications/actions/applications.actions";
import { ApplicationsBoard } from "@/features/applications/components/applications-board";
import { getUserResumes } from "@/features/resume/actions/resume.actions";

export const metadata = { title: "Applications" };

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string | string[] }>;
}) {
  const [{ job }, applications, resumes] = await Promise.all([
    searchParams,
    getApplications(),
    getUserResumes(),
  ]);

  return (
    <PageWrapper>
      <ApplicationsBoard
        applications={applications}
        resumes={resumes.map((resume) => ({ id: resume.id, title: resume.title || "Untitled resume" }))}
        openJobId={typeof job === "string" && job ? job : null}
      />
    </PageWrapper>
  );
}
