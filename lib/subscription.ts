

import { prisma } from "@/lib/db";
import { UpgradeRequiredError } from "@/lib/errors";
import { AIFeature, Plan, TimedAccess } from "@/lib/generated/prisma";
import {
  AI_FEATURE_LABELS,
  AI_LIMITS,
  RESUME_LIMITS,
  TRIAL_DAYS,
} from "@/lib/plans";

function currentPeriodStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

// ─── Plan ─────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a user's Pro comes from. */
export type PlanSource = "subscription" | "trial" | "pass";

export type PlanStatus = {
  plan: Plan;
  /** null on Free. */
  source: PlanSource | null;
  /** When a trial or pass ends; null for a subscription or Free. */
  endsAt: Date | null;
};

type PlanRow = { plan: Plan; accessEndsAt: Date | null; accessKind: TimedAccess | null };

const PLAN_ROW = { plan: true, accessEndsAt: true, accessKind: true } as const;

/**
 * The plan a subscription row gives at `now`. A paid plan wins; otherwise a
 * trial or pass gives Pro until its end, and then it's Free again with no
 * webhook or job involved.
 */
export function planStatusOf(row: PlanRow | null, now = new Date()): PlanStatus {
  if (row && row.plan !== Plan.FREE) return { plan: row.plan, source: "subscription", endsAt: null };
  if (row?.accessEndsAt && row.accessEndsAt.getTime() > now.getTime()) {
    return {
      plan: Plan.PRO,
      source: row.accessKind === TimedAccess.TRIAL ? "trial" : "pass",
      endsAt: row.accessEndsAt,
    };
  }
  return { plan: Plan.FREE, source: null, endsAt: null };
}

export async function getPlanStatus(userId: string): Promise<PlanStatus> {
  const row = await prisma.subscription.findUnique({ where: { userId }, select: PLAN_ROW });
  return planStatusOf(row);
}

/** Every plan check goes through here, so a trial or pass counts everywhere. */
export async function getUserPlan(userId: string): Promise<Plan> {
  return (await getPlanStatus(userId)).plan;
}

/** Whether the user can start the free trial: on Free, and never had one. */
export async function canStartTrial(userId: string): Promise<boolean> {
  const row = await prisma.subscription.findUnique({
    where: { userId },
    select: { ...PLAN_ROW, trialUsedAt: true },
  });
  return planStatusOf(row).plan === Plan.FREE && !row?.trialUsedAt;
}

export type TrialResult = { ok: true; endsAt: Date } | { ok: false; error: string };

/**
 * Starts the account's one free trial: Pro for TRIAL_DAYS. The checks are in
 * the update itself, so two clicks start one trial, and a pass or payment that
 * lands first makes this one refuse.
 */
export async function startTrialFor(userId: string, now = new Date()): Promise<TrialResult> {
  await prisma.subscription.createMany({ data: [{ userId }], skipDuplicates: true });
  const endsAt = new Date(now.getTime() + TRIAL_DAYS * DAY_MS);
  const { count } = await prisma.subscription.updateMany({
    where: {
      userId,
      trialUsedAt: null,
      plan: Plan.FREE,
      OR: [{ accessEndsAt: null }, { accessEndsAt: { lte: now } }],
    },
    data: { trialUsedAt: now, accessEndsAt: endsAt, accessKind: TimedAccess.TRIAL },
  });
  if (count === 1) return { ok: true, endsAt };

  // Refused: read the row again only to say why.
  const row = await prisma.subscription.findUnique({
    where: { userId },
    select: { ...PLAN_ROW, trialUsedAt: true },
  });
  if (planStatusOf(row, now).plan !== Plan.FREE) return { ok: false, error: "You already have Pro." };
  return { ok: false, error: "You've already had your free week of Pro." };
}

export async function checkResumeLimit(userId: string): Promise<void> {
  const plan = await getUserPlan(userId);
  const limit = RESUME_LIMITS[plan];
  if (limit === Infinity) return;

  const count = await prisma.resume.count({
    where: { userId, isDeleted: false },
  });

  if (count >= limit) {
    throw new UpgradeRequiredError(
      `You've reached your ${limit}-resume limit on the Free plan.`,
      { feature: "resumes", requiredPlan: "PRO", usage: { used: count, limit } },
    );
  }
}

// ─── AI access & usage ────────────────────────────────────────────────────────

export type AIUsageReservation = {
  /** Gives the credit back, for when the AI call fails. */
  refund: () => Promise<void>;
};

/**
 * Uses one of the user's monthly credits for the feature. Throws
 * `UpgradeRequiredError` when the plan doesn't include the feature or this
 * month's credits are used up. Call it before the AI call, and refund the
 * credit if that call fails.
 *
 * The limit check is part of the increment (`count < limit` in the update),
 * so parallel calls can't spend more than the limit.
 */
export async function reserveAIUsage(
  userId: string,
  feature: AIFeature,
): Promise<AIUsageReservation> {
  const plan = await getUserPlan(userId);
  const limit = AI_LIMITS[plan][feature];
  if (limit === 0) {
    throw new UpgradeRequiredError(
      `${AI_FEATURE_LABELS[feature]} requires a Pro plan.`,
      { feature, requiredPlan: "PRO" },
    );
  }

  const where = { userId, feature, periodStart: currentPeriodStart() };
  const increment = () =>
    prisma.usageRecord.updateMany({
      where: limit === Infinity ? where : { ...where, count: { lt: limit } },
      data: { count: { increment: 1 } },
    });

  let reserved = (await increment()).count === 1;
  if (!reserved) {
    // No record yet this month, or the credits are used up.
    const created = await prisma.usageRecord.createMany({
      data: [{ ...where, count: 1 }],
      skipDuplicates: true,
    });
    // Another call may have created the record first: count against it.
    reserved = created.count === 1 || (await increment()).count === 1;
  }

  if (!reserved) {
    throw new UpgradeRequiredError(
      `You've used all ${limit} ${AI_FEATURE_LABELS[feature]} credits for this month.`,
      { feature, requiredPlan: "PRO", usage: { used: limit, limit } },
    );
  }

  return {
    refund: async () => {
      try {
        await prisma.usageRecord.updateMany({
          where: { ...where, count: { gt: 0 } },
          data: { count: { decrement: 1 } },
        });
      } catch (error) {
        console.error("[usage] Could not refund an AI credit", error);
      }
    },
  };
}

// ─── Usage summary (for UI display) ──────────────────────────────────────────

export type UsageSummaryItem = {
  feature: AIFeature;
  label: string;
  used: number;
  limit: number;
  /** true when the feature is hard-blocked (limit === 0) */
  hardBlocked: boolean;
};

/**
 * Returns the current month's AI usage for every feature,
 * shaped for direct consumption by the copilot panel UI.
 */
export async function getUsageSummary(
  userId: string,
  plan?: Plan
): Promise<UsageSummaryItem[]> {
  const effectivePlan = plan ?? await getUserPlan(userId);
  const periodStart = currentPeriodStart();

  const records = await prisma.usageRecord.findMany({
    where: { userId, periodStart },
    select: { feature: true, count: true },
  });

  const usageMap = Object.fromEntries(records.map((r) => [r.feature, r.count]));

  return (Object.values(AIFeature) as AIFeature[]).map((feature) => {
    const limit = AI_LIMITS[effectivePlan][feature];
    const used = usageMap[feature] ?? 0;
    return {
      feature,
      label: AI_FEATURE_LABELS[feature],
      used,
      limit,
      hardBlocked: limit === 0,
    };
  });
}

