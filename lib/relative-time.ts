const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 86_400],
  ["month", 30 * 86_400],
  ["week", 7 * 86_400],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/**
 * How long ago a date was, in words: "just now", "5 minutes ago",
 * "yesterday", "last month". A date after `now` counts as just now, so a
 * clock that's a few seconds behind never says "in 10 seconds".
 */
export function formatFromNow(date: Date | string | number, now = Date.now()): string {
  const time = new Date(date).getTime();
  if (Number.isNaN(time)) return "";
  const seconds = Math.min(0, (time - now) / 1000);
  for (const [unit, size] of UNITS) {
    if (-seconds >= size) return format.format(Math.round(seconds / size), unit);
  }
  return "just now";
}
