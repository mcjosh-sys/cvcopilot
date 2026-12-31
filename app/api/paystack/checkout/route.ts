import { env } from "@/env";
import { initializeOneOffTransaction, initializeTransaction } from "@/lib/paystack";
import { isBillingInterval, proPlanCode } from "@/lib/paystack-plans";
import { PASS } from "@/lib/plans";
import { getPlanStatus } from "@/lib/subscription";
import { auth, currentUser } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await currentUser();
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const email =
      user.emailAddresses[0]?.emailAddress ?? `${userId}@cvcopilot.app`;

    // callback_url: Paystack redirects here after payment.
    // This activates the subscription immediately, acting as a fallback
    // if the webhook is delayed or fails.
    const callbackUrl = `${env.NEXT_PUBLIC_APP_URL}/api/paystack/callback`;

    // The job hunt pass: one payment, amount and currency always ours.
    if (body && typeof body === "object" && "kind" in body && body.kind === "pass") {
      // A subscriber already has Pro, and a pass would run down alongside it unused.
      if ((await getPlanStatus(userId)).source === "subscription") {
        return NextResponse.json({ error: "You already have Pro." }, { status: 409 });
      }
      const transaction = await initializeOneOffTransaction(
        email,
        { amount: PASS.amount, currency: PASS.currency },
        { userId, kind: "pass" },
        callbackUrl,
      );
      return NextResponse.json({ authorizationUrl: transaction.authorization_url });
    }

    // Only the interval comes from the browser. The plan code is always ours.
    const interval =
      body && typeof body === "object" && "interval" in body
        ? body.interval
        : undefined;
    if (!isBillingInterval(interval)) {
      return NextResponse.json(
        { error: "interval must be \"monthly\" or \"annual\"" },
        { status: 400 },
      );
    }

    const transaction = await initializeTransaction(
      email,
      proPlanCode(interval),
      { userId },          // echoed back in webhook & callback metadata
      callbackUrl,
    );

    return NextResponse.json({ authorizationUrl: transaction.authorization_url });
  } catch (err) {
    console.error("[Paystack checkout] Error:", err);
    return NextResponse.json(
      { error: "Failed to create checkout session" },
      { status: 500 },
    );
  }
}
