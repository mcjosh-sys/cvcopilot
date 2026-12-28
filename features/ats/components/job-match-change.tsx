import { ArrowRight } from "lucide-react";
import type { JobMatchChange } from "../engine/job-match";

const SHOWN = 6;

function termList(terms: string[]): string {
  const shown = terms.slice(0, SHOWN);
  const rest = terms.length - shown.length;
  const items = rest > 0 ? [...shown, `${rest} more`] : shown;
  return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(items);
}

/** The keyword match before and after a tailored rewrite, shown above its diff. */
export function JobMatchChangeSummary({ change }: { change: JobMatchChange }) {
  const { before, after, gained, lost } = change;
  const missing = after.missing.map((k) => k.term);

  return (
    <section
      aria-labelledby="job-match-change-heading"
      className="mb-4 space-y-2 rounded-md border px-4 py-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="job-match-change-heading" className="text-sm font-semibold">
          Keyword match
        </h3>
        <p className="flex items-baseline gap-1.5 tabular-nums">
          <span className="sr-only">
            From {before.percent}% to {after.percent}%
          </span>
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            {before.percent}%
          </span>
          <ArrowRight aria-hidden="true" className="size-3.5 self-center text-muted-foreground" />
          <span aria-hidden="true" className="font-chalk text-2xl leading-none">
            {after.percent}%
          </span>
        </p>
      </div>
      <dl className="space-y-1 text-xs leading-relaxed">
        {gained.length > 0 && (
          <div>
            <dt className="inline font-medium">New to your resume: </dt>
            <dd className="inline">
              {termList(gained)}.{" "}
              {gained.length === 1
                ? "It wasn't anywhere in it before; keep it only if it's true for you."
                : "None of these were anywhere in it before; keep only the ones that are true for you."}
            </dd>
          </div>
        )}
        {lost.length > 0 && (
          <div>
            <dt className="inline font-medium text-mark">No longer uses: </dt>
            <dd className="inline">{termList(lost)}</dd>
          </div>
        )}
        {missing.length > 0 && (
          <div className="text-muted-foreground">
            <dt className="inline font-medium">Still missing: </dt>
            <dd className="inline">
              {termList(missing)}. Add only the ones you can back up.
            </dd>
          </div>
        )}
      </dl>
      {gained.length === 0 && lost.length === 0 && (
        <p className="text-xs text-muted-foreground">
          The tailored version uses the same terms from the posting.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        This counts the posting&apos;s terms your resume uses. It doesn&apos;t predict whether
        you&apos;ll get the job.
      </p>
    </section>
  );
}
