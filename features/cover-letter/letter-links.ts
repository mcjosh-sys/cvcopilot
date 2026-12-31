/** A job's cover letter page. */
export function coverLetterHref(jobId: string): string {
  return `/applications/${encodeURIComponent(jobId)}/cover-letter`;
}

/**
 * Where an old editor link to a letter goes. Letters used to open in the
 * editor (`/editor?id=…&view=letter&job=…`, from the board); they have their
 * own page now. Null for any other editor address.
 */
export function oldLetterLinkTarget(params: Record<string, string | string[] | undefined>): string | null {
  const { view, job } = params;
  if (view !== "letter" || typeof job !== "string" || !job) return null;
  return coverLetterHref(job);
}
