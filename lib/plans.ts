import { AIFeature, Plan } from "@/lib/generated/prisma";

export const FREE_TEMPLATES = ["aurora", "ledger", "slate"] as const;

export const FREE_COLOR = "default";
export const FREE_BORDER_STYLE = "SQUIRCLE";

/** How long the free trial of Pro lasts. One per account, no card. */
export const TRIAL_DAYS = 7;

/**
 * The job hunt pass: 30 days of Pro for one payment, no renewal. Shown in
 * dollars and charged in naira at the Pro plans' rate (₦1,371.31 to the
 * dollar), since this Paystack account can't charge USD. A charge for any
 * other amount or currency is never applied. If Paystack is ever set to make
 * customers pay the fees, the charged amount includes them and no pass would
 * apply, so change that check first.
 */
export const PASS = {
  days: 30,
  price: "$10.55",
  /** In kobo: ₦14,467.32. */
  amount: 1_446_732,
  currency: "NGN",
} as const;

/** Plan dates are shown in Lagos time, on the server and in the browser alike. */
export const DATE_TIME_ZONE = "Africa/Lagos";

/** A window event for when the plan changes in this tab, so the top bar's badge catches up. */
export const PLAN_CHANGED_EVENT = "cvcopilot:plan-changed";

export const RESUME_LIMITS: Record<Plan, number> = {
  FREE: 2,
  PRO: Infinity,
  TEAM: Infinity,
};

export const AI_LIMITS: Record<Plan, Record<AIFeature, number>> = {
  FREE: {
    REWRITE: 0,
    TAILOR: 0,
    SUGGESTIONS: 1,
    BULLETS: 20,
    IMPORT: 2,
    COVER_LETTER: 1,
    INTERVIEW_PREP: 1,
  },
  PRO: {
    REWRITE: 10,
    TAILOR: 10,
    SUGGESTIONS: 20,
    BULLETS: 300,
    IMPORT: 20,
    COVER_LETTER: 20,
    INTERVIEW_PREP: 20,
  },
  TEAM: {
    REWRITE: 10,
    TAILOR: 10,
    SUGGESTIONS: 20,
    BULLETS: 300,
    IMPORT: 20,
    COVER_LETTER: 20,
    INTERVIEW_PREP: 20,
  },
};

export const AI_FEATURE_LABELS: Record<AIFeature, string> = {
  REWRITE: "AI Rewrite",
  TAILOR: "AI Tailor to Job",
  SUGGESTIONS: "AI Suggestions",
  BULLETS: "AI Bullet Converter",
  IMPORT: "CV import",
  COVER_LETTER: "AI Cover Letter",
  INTERVIEW_PREP: "AI Interview Prep",
};
