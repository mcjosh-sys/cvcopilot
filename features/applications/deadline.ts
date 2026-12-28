/**
 * Deadlines are calendar dates ("YYYY-MM-DD"). They're compared with the
 * viewer's own date, so "due today" means today where the viewer is.
 */

const DAY_MS = 86_400_000;

/** The viewer's date as "YYYY-MM-DD", in their time zone. */
export function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const utc = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

/** Whole days from `today` to `deadline`; negative once it has passed. */
export function daysUntil(deadline: string, today: string): number {
  return Math.round((utc(deadline) - utc(today)) / DAY_MS);
}

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "15 Jan", with the year when it isn't this year's. */
export function formatDay(day: string, today: string): string {
  const date = new Date(utc(day));
  return day.slice(0, 4) === today.slice(0, 4) ? shortDate.format(date) : longDate.format(date);
}

export type DeadlineTone = "passed" | "today" | "soon" | "later";

/** Within this many days, a deadline is shown as soon. */
const SOON_DAYS = 3;

/** How a deadline reads on a card: "Due in 3 days", "Due today", "Was due 26 Dec". */
export function deadlineLabel(deadline: string, today: string): { text: string; tone: DeadlineTone } {
  const days = daysUntil(deadline, today);
  if (days < -1) return { text: `Was due ${formatDay(deadline, today)}`, tone: "passed" };
  if (days === -1) return { text: "Was due yesterday", tone: "passed" };
  if (days === 0) return { text: "Due today", tone: "today" };
  if (days === 1) return { text: "Due tomorrow", tone: "soon" };
  if (days <= SOON_DAYS) return { text: `Due in ${days} days`, tone: "soon" };
  if (days < 7) return { text: `Due in ${days} days`, tone: "later" };
  return { text: `Due ${formatDay(deadline, today)}`, tone: "later" };
}
