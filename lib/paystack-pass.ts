import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { PASS } from "@/lib/plans";

export type PassCharge = {
  reference: string | undefined;
  userId: string | undefined;
  /** In the currency's minor unit, as Paystack reports it. */
  amount: unknown;
  currency: unknown;
  planCode: string | undefined;
  paidAt: string | null | undefined;
};

export type PassResult = "applied" | "already-applied" | "ignored";

/**
 * Adds 30 days of Pro for a paid job hunt pass. The callback and the
 * charge.success webhook both call this for the same payment.
 *
 * - The real guard is the charge itself: no plan, and exactly the pass's amount
 *   and currency. Anyone can create a charge on our account with the public
 *   key, any metadata and any amount, so `kind: "pass"` alone proves nothing.
 *   A pass charge that doesn't match (say the price changed while a checkout
 *   was open) is logged with its reference so it can be applied or refunded
 *   by hand.
 * - The reference is stored first, with ON CONFLICT DO NOTHING, so a replay
 *   adds nothing. (A unique-violation error would abort the transaction.)
 * - The days are added in one UPDATE from the stored end, so passes stack on
 *   each other and on a trial, and two applied at once add 60 days.
 */
export async function applyPassPayment(charge: PassCharge): Promise<PassResult> {
  const { reference, userId, amount, currency, planCode } = charge;
  if (planCode || amount !== PASS.amount || currency !== PASS.currency || !userId || !reference) {
    console.error("[applyPassPayment] Not applied: the charge doesn't match the pass", {
      reference,
      userId,
      amount,
      currency,
      planCode,
    });
    return "ignored";
  }

  const paid = charge.paidAt ? new Date(charge.paidAt) : null;
  const paidAt = paid && !Number.isNaN(paid.getTime()) ? paid : null;

  // A user who has never opened billing has no row to extend yet.
  await prisma.subscription.createMany({ data: [{ userId }], skipDuplicates: true });

  return prisma.$transaction(
    async (tx) => {
      const stored = await tx.$executeRaw`
        INSERT INTO "pass_payments" ("id", "userId", "reference", "amount", "currency", "paidAt")
        VALUES (${randomUUID()}, ${userId}, ${reference}, ${PASS.amount}, ${PASS.currency}, ${paidAt})
        ON CONFLICT ("reference") DO NOTHING`;
      if (stored === 0) return "already-applied";

      // Columns are UTC timestamps without a time zone, as Prisma writes them.
      const extended = await tx.$executeRaw`
        UPDATE "user_subscriptions"
        SET "accessEndsAt" = GREATEST(timezone('UTC', now()), COALESCE("accessEndsAt", timezone('UTC', now())))
              + make_interval(days => ${PASS.days}::int),
            "accessKind" = 'PASS',
            "updatedAt" = timezone('UTC', now())
        WHERE "userId" = ${userId}`;
      if (extended !== 1) throw new Error("No subscription row to extend");
      return "applied";
    },
    { maxWait: 5_000, timeout: 15_000 },
  );
}
