/**
 * The job whose letter is open, per resume, while the page is open. The
 * letter view unmounts on every tab switch, and coming back should show the
 * letter the user picked, so the pick lives outside it.
 *
 * The board's "Cover letter" seeds it: the editor reads `?job=` on its first
 * render, before the letter view mounts (it waits for the resume to load),
 * and then drops `job` from the address.
 */
const pickedJobs = new Map<string, string>();

export function pickedJob(resumeId: string): string | null {
  return pickedJobs.get(resumeId) ?? null;
}

export function pickJob(resumeId: string, jobId: string) {
  pickedJobs.set(resumeId, jobId);
}
