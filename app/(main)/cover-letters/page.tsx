import { PageWrapper } from "@/components/page-wrapper";
import { getCoverLettersPage } from "@/features/cover-letter/actions/cover-letter.actions";
import { CoverLettersList } from "@/features/cover-letter/components/cover-letters-list";

export const metadata = { title: "Cover letters" };

export default async function CoverLettersPage() {
  const page = await getCoverLettersPage();
  return (
    <PageWrapper>
      <CoverLettersList {...page} />
    </PageWrapper>
  );
}
