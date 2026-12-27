import { describe, expect, test } from "bun:test";
import { formatFromNow } from "@/lib/relative-time";

const now = Date.parse("2026-12-27T12:00:00Z");
const ago = (seconds: number) => new Date(now - seconds * 1000);

describe("formatFromNow", () => {
  test("recent and future dates are just now", () => {
    expect(formatFromNow(ago(0), now)).toBe("just now");
    expect(formatFromNow(ago(59), now)).toBe("just now");
    expect(formatFromNow(ago(-30), now)).toBe("just now");
  });

  test("minutes, hours and days", () => {
    expect(formatFromNow(ago(60), now)).toBe("1 minute ago");
    expect(formatFromNow(ago(5 * 60), now)).toBe("5 minutes ago");
    expect(formatFromNow(ago(3 * 3600), now)).toBe("3 hours ago");
    expect(formatFromNow(ago(86_400), now)).toBe("yesterday");
    expect(formatFromNow(ago(3 * 86_400), now)).toBe("3 days ago");
  });

  test("weeks, months and years", () => {
    expect(formatFromNow(ago(7 * 86_400), now)).toBe("last week");
    expect(formatFromNow(ago(14 * 86_400), now)).toBe("2 weeks ago");
    expect(formatFromNow(ago(30 * 86_400), now)).toBe("last month");
    expect(formatFromNow(ago(90 * 86_400), now)).toBe("3 months ago");
    expect(formatFromNow(ago(365 * 86_400), now)).toBe("last year");
    expect(formatFromNow(ago(3 * 365 * 86_400), now)).toBe("3 years ago");
  });

  test("accepts ISO strings and timestamps; invalid dates give nothing", () => {
    expect(formatFromNow("2026-12-27T11:55:00Z", now)).toBe("5 minutes ago");
    expect(formatFromNow(now - 120_000, now)).toBe("2 minutes ago");
    expect(formatFromNow("not a date", now)).toBe("");
  });
});
