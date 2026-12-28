"use client";

import { useToday } from "@/hooks/use-today";
import { cn } from "@/lib/utils";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { UpcomingDeadline } from "../actions/applications.actions";
import { STATUS_LABELS } from "../application-fields";
import { daysUntil, deadlineLabel } from "../deadline";

/** How many the dashboard shows. */
const SHOWN = 3;

/**
 * The dashboard's next deadlines. The server sends a few from yesterday
 * on, since it doesn't know the viewer's date; ones already past here are
 * dropped.
 */
export function NextDeadlines({ deadlines }: { deadlines: UpcomingDeadline[] }) {
  const today = useToday();
  const upcoming = (today ? deadlines.filter((d) => daysUntil(d.deadline, today) >= 0) : deadlines).slice(
    0,
    SHOWN,
  );

  return (
    <section aria-labelledby="next-deadlines" className="space-y-3">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="next-deadlines" className="text-base font-semibold">
          Next deadlines
        </h2>
        <Link
          href="/applications"
          className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-mark hover:underline"
        >
          Applications
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
      {upcoming.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No deadlines coming up. Add the jobs you&apos;re applying for on the{" "}
          <Link href="/applications" className="rounded-sm font-medium text-mark hover:underline">
            applications board
          </Link>{" "}
          to see their closing dates here.
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {upcoming.map((d) => {
            const label = today ? deadlineLabel(d.deadline, today) : null;
            return (
              <li key={d.id}>
                <Link
                  href={`/applications?job=${encodeURIComponent(d.id)}`}
                  className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-accent/60"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{d.role}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {d.company} · {STATUS_LABELS[d.status]}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-sm tabular-nums",
                      label?.tone === "today" || label?.tone === "soon"
                        ? "font-semibold text-mark"
                        : "text-muted-foreground",
                    )}
                  >
                    {label?.text}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
