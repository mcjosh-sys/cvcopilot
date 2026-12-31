import type { ApplicationCard, ApplicationDetails } from "./actions/applications.actions";
import { APPLICATION_STATUSES, OPEN_STATUSES, type ApplicationStatus } from "./application-fields";

/** The statuses that get a column; the rest go under Closed. */
export const BOARD_COLUMNS = OPEN_STATUSES;

export const CLOSED_STATUSES = APPLICATION_STATUSES.filter((status) => !OPEN_STATUSES.includes(status));

/** One line under each column's name. */
export const STATUS_HINTS: Record<ApplicationStatus, string> = {
  SAVED: "Not applied yet",
  APPLIED: "Sent, waiting to hear",
  INTERVIEW: "Talking to them",
  OFFER: "They made an offer",
  REJECTED: "Not this time",
  WITHDRAWN: "You stepped back",
};

/** Soonest deadline first, then the most recently changed. */
export function compareCards(a: ApplicationCard, b: ApplicationCard): number {
  if (a.deadline !== b.deadline) {
    if (!a.deadline) return 1;
    if (!b.deadline) return -1;
    return a.deadline < b.deadline ? -1 : 1;
  }
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
}

/** Cards by status, each group in board order. */
export function groupByStatus(cards: ApplicationCard[]): Record<ApplicationStatus, ApplicationCard[]> {
  const groups = Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, []])) as unknown as Record<
    ApplicationStatus,
    ApplicationCard[]
  >;
  for (const card of cards) groups[card.status].push(card);
  for (const status of APPLICATION_STATUSES) groups[status].sort(compareCards);
  return groups;
}

/**
 * A saved application as a card, until the board reloads with its match.
 * The old match is kept only while it can still apply: the job is open,
 * has a description, and uses the same resume. The reload replaces it.
 */
export function toCard(details: ApplicationDetails, previous?: ApplicationCard): ApplicationCard {
  const { jobDescription, ...rest } = details;
  const hasJobDescription = jobDescription.trim() !== "";
  const sameResume = previous?.resume?.id === details.resume?.id;
  const open = OPEN_STATUSES.includes(details.status);
  return {
    ...rest,
    hasJobDescription,
    match: open && hasJobDescription && sameResume ? (previous?.match ?? null) : null,
    // The form doesn't touch the letter; a new job has none.
    hasLetter: previous?.hasLetter ?? false,
  };
}
