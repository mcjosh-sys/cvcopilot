import { PageWrapper } from "@/components/page-wrapper";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { getBillingData } from "./actions";
import { CancelSubscriptionButton } from "./cancel-button";
import { TrialButton } from "@/components/trial-button";
import { PassButton } from "@/components/pass-button";
import { DATE_TIME_ZONE, PASS, TRIAL_DAYS } from "@/lib/plans";

export const metadata = {
  title: "Billing",
  description: "Manage your CV Copilot subscription and usage.",
};

function fmt(date: Date | null) {
  if (!date) return "Not available";
  // Lagos time, as the trial toast shows it: the server runs in UTC.
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: DATE_TIME_ZONE,
  });
}

const PRO_INCLUDES: [string, string][] = [
  ["Resumes", "Unlimited"],
  ["Templates", "All 15"],
  ["Profile photo", "On 5 templates"],
  ["Colour themes and borders", "All"],
  ["AI Rewrite", "10 a month"],
  ["AI Tailor to Job", "10 a month"],
  ["AI Suggestions", "20 a month"],
  ["AI Bullet Converter", "300 a month"],
  ["CV import", "20 a month"],
  ["PDF export", "Unlimited"],
  ["ATS check", "Included"],
];

const FREE_INCLUDES: [string, string][] = [
  ["Resumes", "2"],
  ["Templates", "Aurora, Ledger, Slate"],
  ["Colour theme", "Default"],
  ["AI Suggestions", "1 a month"],
  ["AI Bullet Converter", "20 a month"],
  ["CV import", "2 a month"],
  ["PDF export", "Unlimited"],
  ["ATS check", "Included"],
];

const meterClass = "h-2 rounded-[2px] bg-border";

export default async function BillingPage() {
  const { plan, status, trialAvailable, resumeCount, resumeLimit, subscription, usage } =
    await getBillingData();

  const isPro = plan === "PRO" || plan === "TEAM";
  const planName = plan === "TEAM" ? "Team" : isPro ? "Pro" : "Free";
  const planLabel =
    status.source === "trial" ? "Pro trial" : status.source === "pass" ? "Pro pass" : planName;

  return (
    <PageWrapper>
      <header className="space-y-2">
        <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl [font-variation-settings:'opsz'_48]">
          Billing
        </h1>
        <p className="text-sm text-muted-foreground">
          Your plan, renewal and this month&apos;s usage.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="gap-5">
            <CardHeader>
              <div className="flex items-baseline justify-between gap-4">
                <CardTitle className="text-base">Current plan</CardTitle>
                <span className="text-lg font-semibold">{planLabel}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {status.source === "subscription" ? (
                subscription &&
                (subscription.paystackSubscriptionCode || subscription.currentPeriodEnd) ? (
                  <>
                    <dl className="divide-y rounded-md border text-sm">
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <dt className="text-muted-foreground">
                          {subscription.cancelAtPeriodEnd
                            ? "Access until"
                            : "Next renewal"}
                        </dt>
                        <dd className="font-medium tabular-nums">
                          {fmt(subscription.currentPeriodEnd)}
                        </dd>
                      </div>
                      {subscription.paystackPlanCode && (
                        <div className="flex items-center justify-between gap-4 px-4 py-3">
                          <dt className="text-muted-foreground">Plan code</dt>
                          <dd className="min-w-0">
                            <code className="block truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">
                              {subscription.paystackPlanCode}
                            </code>
                          </dd>
                        </div>
                      )}
                    </dl>
                    {subscription.cancelAtPeriodEnd ? (
                      <div
                        role="status"
                        className="flex items-start gap-2 rounded-md border border-tape/70 bg-tape/15 px-3 py-2.5 text-sm"
                      >
                        <CalendarDays
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <p>
                          Your subscription is cancelled and won&apos;t renew. You
                          keep Pro until{" "}
                          <strong className="font-semibold">
                            {fmt(subscription.currentPeriodEnd)}
                          </strong>
                          .
                        </p>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-sm text-muted-foreground">
                          Renews automatically. You can cancel at any time.
                        </p>
                        <CancelSubscriptionButton />
                      </div>
                    )}
                  </>
                ) : (
                  <p className="max-w-prose text-sm text-muted-foreground">
                    Your {planName} access is active. Renewal details aren&apos;t
                    available here; email support@cvcopilot.app if you need them.
                  </p>
                )
              ) : status.source ? (
                <>
                  <dl className="divide-y rounded-md border text-sm">
                    <div className="flex items-center justify-between gap-4 px-4 py-3">
                      <dt className="text-muted-foreground">
                        {status.source === "trial" ? "Free trial ends" : "Pass ends"}
                      </dt>
                      <dd className="font-medium tabular-nums">{fmt(status.endsAt)}</dd>
                    </div>
                  </dl>
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-md border border-tape/70 bg-tape/15 px-3 py-2.5 text-sm"
                  >
                    <CalendarDays className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <p>
                      You have Pro until{" "}
                      <strong className="font-semibold">{fmt(status.endsAt)}</strong>.
                      Then you&apos;re back on Free, with everything you made kept.
                      Nothing renews, so there&apos;s nothing to cancel.
                    </p>
                  </div>
                  <div className="space-y-3">
                    <p className="max-w-prose text-sm text-muted-foreground">
                      Still job hunting? A {PASS.days}-day pass is {PASS.price}, paid
                      once, and its days start after {fmt(status.endsAt)}. Or
                      subscribe for $9 a month or $79 a year, which starts when you
                      pay.
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <PassButton
                        label={`Add ${PASS.days} days, ${PASS.price}`}
                      />
                      <Button asChild variant="outline">
                        <Link href="/#pricing">See Pro plans</Link>
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Paid in naira at checkout.
                    </p>
                  </div>
                </>
              ) : (
                <div className="space-y-4">
                  {trialAvailable ? (
                    <>
                      <p className="max-w-prose text-sm text-muted-foreground">
                        Try Pro free for {TRIAL_DAYS} days: unlimited resumes, all
                        15 templates and Pro&apos;s monthly AI limits. No card, and
                        nothing to cancel. Afterwards you&apos;re back on Free with
                        everything you made kept.
                      </p>
                      <div className="flex flex-wrap items-center gap-3">
                        <TrialButton />
                        <Button asChild variant="outline">
                          <Link href="/#pricing">See Pro plans</Link>
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="max-w-prose text-sm text-muted-foreground">
                        Pro gives you unlimited resumes, all 15 templates and higher
                        monthly AI limits for $9 a month or $79 a year.
                      </p>
                      <Button asChild variant="tape">
                        <Link href="/#pricing">Upgrade to Pro</Link>
                      </Button>
                    </>
                  )}
                  <div className="space-y-2 border-t pt-4">
                    <p className="max-w-prose text-sm text-muted-foreground">
                      <span className="font-medium text-foreground">
                        Job hunting for a month?
                      </span>{" "}
                      A {PASS.days}-day pass gives you Pro for {PASS.price}, paid
                      once. No renewal, nothing to cancel.
                    </p>
                    <PassButton label={`Buy a ${PASS.days}-day pass`} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Prices in US dollars, paid in naira at checkout.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="gap-5">
            <CardHeader>
              <CardTitle className="text-base">AI usage this month</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {usage.map((item) => {
                const pct = item.hardBlocked
                  ? 0
                  : item.limit === 0
                    ? 0
                    : Math.min(100, Math.round((item.used / item.limit) * 100));

                const isExhausted =
                  !item.hardBlocked && item.used >= item.limit;

                return (
                  <div key={item.feature} className="space-y-2">
                    <div className="flex items-baseline justify-between gap-4 text-sm">
                      <span className="font-medium">{item.label}</span>
                      {item.hardBlocked ? (
                        <span className="text-muted-foreground">Pro only</span>
                      ) : (
                        <span
                          className={cn(
                            "tabular-nums",
                            isExhausted
                              ? "font-semibold text-destructive"
                              : "text-muted-foreground",
                          )}
                        >
                          {item.used} of {item.limit}
                          {isExhausted && " used"}
                        </span>
                      )}
                    </div>
                    {!item.hardBlocked && (
                      <Progress
                        value={pct}
                        aria-label={`${item.label} used this month`}
                        className={cn(
                          meterClass,
                          isExhausted
                            ? "[&>div]:bg-destructive"
                            : "[&>div]:bg-mark",
                        )}
                      />
                    )}
                  </div>
                );
              })}

              <p className="border-t pt-4 text-xs text-muted-foreground">
                Counts reset on the 1st of each month.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="gap-5">
            <CardHeader>
              <div className="flex items-baseline justify-between gap-4">
                <CardTitle className="text-base">Resumes</CardTitle>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {resumeLimit === Infinity ? (
                    <>
                      <span className="font-semibold text-foreground">
                        {resumeCount}
                      </span>{" "}
                      made
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-foreground">
                        {resumeCount}
                      </span>{" "}
                      of {resumeLimit}
                    </>
                  )}
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {resumeLimit !== Infinity && (
                <Progress
                  value={Math.min(100, (resumeCount / resumeLimit) * 100)}
                  aria-label="Resumes used"
                  className={cn(meterClass, "[&>div]:bg-mark")}
                />
              )}
              <p className="text-sm text-muted-foreground">
                {isPro
                  ? "No resume limit on Pro."
                  : `The Free plan includes ${resumeLimit} resumes.`}
              </p>
            </CardContent>
          </Card>

          <Card className="gap-5">
            <CardHeader>
              <CardTitle className="text-base">
                {isPro ? "Pro includes" : "Free includes"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="divide-y text-sm">
                {(isPro ? PRO_INCLUDES : FREE_INCLUDES).map(
                  ([label, value]) => (
                    <div
                      key={label}
                      className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0"
                    >
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="text-right font-medium">{value}</dd>
                    </div>
                  ),
                )}
              </dl>
            </CardContent>
          </Card>

          <Card className="gap-2">
            <CardHeader>
              <CardTitle className="text-base">Billing help</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-sm text-muted-foreground">
                If you were charged but your plan hasn&apos;t changed, email us
                and we&apos;ll fix it.
              </p>
              <a
                href="mailto:support@cvcopilot.app"
                className="inline-block rounded-sm text-sm font-medium text-mark underline-offset-4 hover:underline"
              >
                support@cvcopilot.app
              </a>
            </CardContent>
          </Card>
        </div>
      </div>
    </PageWrapper>
  );
}
