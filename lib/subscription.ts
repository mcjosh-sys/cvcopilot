

import { prisma } from "@/lib/db";
import { UpgradeRequiredError } from "@/lib/errors";
import { AIFeature, Plan } from "@/lib/generated/prisma";
import {
  AI_FEATURE_LABELS,
  AI_LIMITS,
  RESUME_LIMITS,
} from "@/lib/plans";

function currentPeriodStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function getUserPlan(userId: string): Promise<Plan> {
  const sub = await prisma.subscription.findUnique({
    where: { userId },
    select: { plan: true },
  });
  return sub?.plan ?? Plan.FREE;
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

