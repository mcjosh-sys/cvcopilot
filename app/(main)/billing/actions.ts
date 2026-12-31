"use server";

import { prisma } from "@/lib/db";
import { RESUME_LIMITS } from "@/lib/plans";
import { getUsageSummary, planStatusOf, type PlanStatus } from "@/lib/subscription";
import { getUserId } from "@/server/action";
import { cancelSubscription, fetchSubscription } from "@/lib/paystack";

export type BillingData = {
  plan: "FREE" | "PRO" | "TEAM";
  /** Where Pro comes from, and when a trial or pass ends. */
  status: PlanStatus;
  /** On Free and never had the free trial. */
  trialAvailable: boolean;
  resumeCount: number;
  resumeLimit: number;
  subscription: {
    paystackSubscriptionCode: string | null;
    paystackPlanCode: string | null;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  usage: {
    feature: string;
    label: string;
    used: number;
    limit: number;
    hardBlocked: boolean;
  }[];
};

export async function getBillingData(): Promise<BillingData> {
  const userId = await getUserId();
  const row = await prisma.subscription.findUnique({
    where: { userId },
    select: {
      plan: true,
      accessEndsAt: true,
      accessKind: true,
      trialUsedAt: true,
      paystackSubscriptionCode: true,
      paystackPlanCode: true,
      currentPeriodEnd: true,
      cancelAtPeriodEnd: true,
    },
  });
  // One read for the plan, so the page agrees with itself.
  const status = planStatusOf(row);
  const [resumes, usage] = await Promise.all([
    prisma.resume.count({ where: { userId, isDeleted: false } }),
    getUsageSummary(userId, status.plan),
  ]);

  return {
    plan: status.plan,
    status,
    trialAvailable: status.plan === "FREE" && !row?.trialUsedAt,
    resumeCount: resumes,
    resumeLimit: RESUME_LIMITS[status.plan],
    subscription: row && {
      paystackSubscriptionCode: row.paystackSubscriptionCode,
      paystackPlanCode: row.paystackPlanCode,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    },
    usage,
  };
}

export async function cancelSubscriptionAction(): Promise<{ ok: boolean; error?: string }> {
  const userId = await getUserId();
  const sub = await prisma.subscription.findUnique({
    where: { userId },
    select: { paystackSubscriptionCode: true },
  });

  if (!sub?.paystackSubscriptionCode) {
    return { ok: false, error: "No active subscription found" };
  }

  // Fetch the email_token from Paystack on demand (not stored, but always retrievable)
  let emailToken: string;
  try {
    const paystackSub = await fetchSubscription(sub.paystackSubscriptionCode);
    emailToken = paystackSub.email_token;
    if (!emailToken) throw new Error("No email_token in Paystack response");
  } catch (err) {
    console.error("[cancelSubscriptionAction] Fetch failed:", err);
    return { ok: false, error: "Could not retrieve subscription details from Paystack" };
  }

  // Tell Paystack directly. This used to POST to /api/paystack/cancel from
  // the server, without the user's session cookie, so the auth check in
  // proxy.ts stopped it before it ever reached Paystack.
  try {
    await cancelSubscription(sub.paystackSubscriptionCode, emailToken);
  } catch (err) {
    console.error("[cancelSubscriptionAction] Cancel failed:", err);
    return { ok: false, error: "Cancellation failed" };
  }

  // Paystack keeps the subscription until the end of the paid period. Record
  // that now so the billing page shows it straight away; the plan itself
  // stays as it is until Paystack reports the subscription has ended.
  await prisma.subscription.update({
    where: { userId },
    data: { cancelAtPeriodEnd: true },
  });

  return { ok: true };
}
