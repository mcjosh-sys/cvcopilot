import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createHmac } from "crypto";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;

const DAY = 24 * 60 * 60 * 1000;
let subs: Row[] = [];
let passes: Row[] = [];
let initCalls: unknown[][] = [];
let verified: Row = {};

const blank = (userId: string, extra: Row = {}): Row => ({
  userId,
  plan: "FREE",
  paystackCustomerCode: null,
  paystackSubscriptionCode: null,
  paystackPlanCode: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  accessEndsAt: null,
  accessKind: null,
  trialUsedAt: null,
  ...extra,
});

/**
 * The two statements applyPassPayment runs, done the way Postgres would: the
 * insert skips a reference that's already stored, and the update adds the
 * days to the later of now and the stored end.
 */
async function executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
  const text = strings.join("?");
  if (text.includes('INSERT INTO "pass_payments"')) {
    const [id, userId, reference, amount, currency, paidAt] = values;
    if (passes.some((p) => p.reference === reference)) return 0;
    passes.push({ id, userId, reference, amount, currency, paidAt });
    return 1;
  }
  if (text.includes('UPDATE "user_subscriptions"')) {
    expect(text).toContain("GREATEST(timezone('UTC', now()), COALESCE(\"accessEndsAt\", timezone('UTC', now())))");
    const [days, userId] = values as [number, string];
    const row = subs.find((r) => r.userId === userId);
    if (!row) return 0;
    const now = Date.now();
    const from = Math.max(now, row.accessEndsAt ? (row.accessEndsAt as Date).getTime() : now);
    row.accessEndsAt = new Date(from + days * DAY);
    row.accessKind = "PASS";
    return 1;
  }
  throw new Error(`unexpected SQL: ${text}`);
}

const subscription = {
  findUnique: async ({ where }: { where: { userId: string } }) => subs.find((r) => r.userId === where.userId) ?? null,
  createMany: async ({ data }: { data: Row[] }) => {
    let count = 0;
    for (const input of data) {
      if (subs.some((r) => r.userId === input.userId)) continue;
      subs.push(blank(input.userId as string));
      count++;
    }
    return { count };
  },
  upsert: async () => {
    throw new Error("a pass must never touch the subscription fields");
  },
  updateMany: async () => ({ count: 0 }),
};

const prisma = {
  subscription,
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
    const saved = structuredClone({ subs, passes });
    try {
      return await run({ $executeRaw: executeRaw });
    } catch (error) {
      ({ subs, passes } = saved);
      throw error;
    }
  },
};

mock.module("@/lib/db", () => ({ prisma }));
mock.module("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: "user_1" }),
  currentUser: async () => ({ emailAddresses: [{ emailAddress: "u@example.com" }] }),
}));
const paystack = await import("@/lib/paystack");
mock.module("@/lib/paystack", () => ({
  ...paystack,
  initializeOneOffTransaction: async (...args: unknown[]) => {
    initCalls.push(["oneOff", ...args]);
    return { authorization_url: "https://pay.example/pass", access_code: "a", reference: "r" };
  },
  initializeTransaction: async (...args: unknown[]) => {
    initCalls.push(["plan", ...args]);
    return { authorization_url: "https://pay.example/plan", access_code: "a", reference: "r" };
  },
  verifyTransaction: async () => verified,
}));

const { applyPassPayment } = await import("@/lib/paystack-pass");
const { planStatusOf } = await import("@/lib/subscription");
const { PASS } = await import("@/lib/plans");
const webhook = await import("@/app/api/paystack/webhook/route");
const callback = await import("@/app/api/paystack/callback/route");
const checkout = await import("@/app/api/paystack/checkout/route");

const charge = (extra: Row = {}) => ({
  reference: "ref_1",
  userId: "user_1",
  amount: PASS.amount,
  currency: "NGN",
  planCode: undefined,
  paidAt: new Date().toISOString(),
  ...extra,
});

/** Days from now until the stored end, to the nearest day. */
const daysLeft = (userId = "user_1") => {
  const end = subs.find((r) => r.userId === userId)?.accessEndsAt as Date | null;
  return end ? Math.round((end.getTime() - Date.now()) / DAY) : null;
};

let errors: ReturnType<typeof spyOn>;

beforeEach(() => {
  subs = [];
  passes = [];
  initCalls = [];
  verified = {};
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

describe("applyPassPayment", () => {
  test("the pass is 30 days for 1,446,732 kobo in naira", () => {
    expect(PASS).toEqual({ days: 30, price: "$10.55", amount: 1_446_732, currency: "NGN" });
  });

  test("a paid pass gives 30 days of Pro, to a user with no row yet", async () => {
    expect(await applyPassPayment(charge())).toBe("applied");
    expect(daysLeft()).toBe(30);
    expect(subs[0]).toMatchObject({ plan: "FREE", accessKind: "PASS", paystackSubscriptionCode: null });
    expect(passes).toEqual([
      expect.objectContaining({ userId: "user_1", reference: "ref_1", amount: PASS.amount, currency: "NGN" }),
    ]);
    expect(planStatusOf(subs[0] as never).source).toBe("pass");
  });

  test("a replay of the same reference adds nothing", async () => {
    await applyPassPayment(charge());
    const end = subs[0].accessEndsAt;
    expect(await applyPassPayment(charge())).toBe("already-applied");
    expect(subs[0].accessEndsAt).toEqual(end);
    expect(passes).toHaveLength(1);
  });

  test("passes stack, and two at once add 60 days", async () => {
    const results = await Promise.all([applyPassPayment(charge()), applyPassPayment(charge({ reference: "ref_2" }))]);
    expect(results).toEqual(["applied", "applied"]);
    expect(daysLeft()).toBe(60);
  });

  test("on a trial, the pass's days start after it, and it's a pass from then on", async () => {
    subs.push(blank("user_1", { accessEndsAt: new Date(Date.now() + 5 * DAY), accessKind: "TRIAL", trialUsedAt: new Date() }));
    expect(await applyPassPayment(charge())).toBe("applied");
    expect(daysLeft()).toBe(35);
    const status = planStatusOf(subs[0] as never);
    expect(status.source).toBe("pass");
    expect(subs[0].trialUsedAt).toBeInstanceOf(Date);
  });

  test("after an old pass ended, the new one counts from now", async () => {
    subs.push(blank("user_1", { accessEndsAt: new Date(Date.now() - 10 * DAY), accessKind: "PASS" }));
    await applyPassPayment(charge());
    expect(daysLeft()).toBe(30);
  });

  test("only an exact pass charge counts; anything else is logged with its reference", async () => {
    const wrong: Row[] = [
      { amount: PASS.amount - 1 },
      { amount: String(PASS.amount) },
      { currency: "USD" },
      { planCode: "PLN_monthly" },
      { userId: undefined },
      { reference: undefined },
    ];
    for (const extra of wrong) {
      expect({ extra, result: await applyPassPayment(charge(extra)) }).toEqual({ extra, result: "ignored" });
    }
    expect(subs).toHaveLength(0);
    expect(passes).toHaveLength(0);
    expect(errors).toHaveBeenCalledTimes(wrong.length);
    expect(errors.mock.calls[0][1]).toMatchObject({ reference: "ref_1", amount: PASS.amount - 1 });
  });
});

function signed(event: unknown) {
  const body = JSON.stringify(event);
  const signature = createHmac("sha512", process.env.PAYSTACK_SECRET_KEY!).update(body).digest("hex");
  return new NextRequest("http://localhost/api/paystack/webhook", {
    method: "POST",
    body,
    headers: { "x-paystack-signature": signature },
  });
}

const webhookCharge = (extra: Row = {}) => ({
  event: "charge.success",
  data: {
    reference: "ref_1",
    status: "success",
    amount: PASS.amount,
    currency: "NGN",
    paid_at: new Date().toISOString(),
    metadata: { userId: "user_1", kind: "pass" },
    customer: { customer_code: "CUS_1" },
    plan: {},
    ...extra,
  },
});

const verifiedPass = (extra: Row = {}): Row => ({
  id: 1,
  reference: "ref_1",
  status: "success",
  amount: PASS.amount,
  currency: "NGN",
  paid_at: new Date().toISOString(),
  metadata: { userId: "user_1", kind: "pass" },
  customer: { id: 1, customer_code: "CUS_1", email: "u@example.com" },
  plan: null,
  ...extra,
});

const callbackFor = (reference: string) =>
  callback.GET(new NextRequest(`http://localhost/api/paystack/callback?reference=${reference}`));
const redirectedTo = (res: Response) => {
  const url = new URL(res.headers.get("location")!);
  return url.pathname + url.search;
};

describe("callback and webhook", () => {
  test("webhook first, then the callback: applied once, and the callback says success for a pass", async () => {
    expect((await webhook.POST(signed(webhookCharge()))).status).toBe(200);
    expect(daysLeft()).toBe(30);
    verified = verifiedPass();
    expect(redirectedTo(await callbackFor("ref_1"))).toBe("/dashboard?payment=success&kind=pass");
    expect(daysLeft()).toBe(30);
    expect(passes).toHaveLength(1);
  });

  test("callback first, then the webhook: still once", async () => {
    verified = verifiedPass();
    expect(redirectedTo(await callbackFor("ref_1"))).toBe("/dashboard?payment=success&kind=pass");
    await webhook.POST(signed(webhookCharge()));
    expect(daysLeft()).toBe(30);
    expect(passes).toHaveLength(1);
  });

  test("a pass charge for the wrong amount isn't applied, and the callback says so", async () => {
    verified = verifiedPass({ amount: 100_00 });
    expect(redirectedTo(await callbackFor("ref_1"))).toBe("/dashboard?payment=failed&reason=not_successful&kind=pass");
    await webhook.POST(signed(webhookCharge({ amount: 100_00 })));
    expect(subs).toHaveLength(0);
    expect(errors).toHaveBeenCalled();
  });

  test("an abandoned pass checkout redirects as failed, without applying", async () => {
    verified = verifiedPass({ status: "abandoned" });
    expect(redirectedTo(await callbackFor("ref_1"))).toBe("/dashboard?payment=failed&reason=not_successful&kind=pass");
    expect(passes).toHaveLength(0);
  });
});

describe("checkout", () => {
  const post = (body: unknown) =>
    checkout.POST(new NextRequest("http://localhost/api/paystack/checkout", { method: "POST", body: JSON.stringify(body) }));

  test("a pass is a one-off charge with our amount, currency and metadata, whatever the client sends", async () => {
    const res = await post({ kind: "pass", amount: 100, currency: "USD", interval: "annual" });
    expect(await res.json()).toEqual({ authorizationUrl: "https://pay.example/pass" });
    expect(initCalls).toHaveLength(1);
    const [type, email, chargeArg, metadata, callbackUrl] = initCalls[0];
    expect(type).toBe("oneOff");
    expect(email).toBe("u@example.com");
    expect(chargeArg).toEqual({ amount: PASS.amount, currency: "NGN" });
    expect(metadata).toEqual({ userId: "user_1", kind: "pass" });
    expect(String(callbackUrl)).toEndWith("/api/paystack/callback");
  });

  test("a paying subscriber is refused a pass; a trial or old pass isn't", async () => {
    subs.push(blank("user_1", { plan: "PRO", paystackSubscriptionCode: "SUB_1" }));
    const res = await post({ kind: "pass" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "You already have Pro." });
    expect(initCalls).toHaveLength(0);

    subs = [blank("user_1", { accessEndsAt: new Date(Date.now() + 3 * DAY), accessKind: "TRIAL" })];
    expect((await post({ kind: "pass" })).status).toBe(200);
  });

  test("the subscription checkout is unchanged", async () => {
    await post({ interval: "monthly" });
    expect(initCalls[0][0]).toBe("plan");
  });
});
