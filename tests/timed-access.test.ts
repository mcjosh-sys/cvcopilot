import { beforeEach, describe, expect, mock, test } from "bun:test";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

let userId = "user_1";
let rows: Row[] = [];
let updates: { where: Where; data: Row }[] = [];
const DAY = 24 * 60 * 60 * 1000;

/** Equality (null too), `{ lte }` and `OR`, the filters the code uses. */
function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === "OR") return (value as Where[]).some((w) => matches(row, w));
    if (value && typeof value === "object" && !(value instanceof Date) && "lte" in value) {
      return row[key] instanceof Date && (row[key] as Date).getTime() <= (value.lte as Date).getTime();
    }
    if (value instanceof Date) return row[key] instanceof Date && (row[key] as Date).getTime() === value.getTime();
    return row[key] === value;
  });
}

const pick = (row: Row, select?: Record<string, boolean>) =>
  select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : { ...row };

const blank = (extra: Row): Row => ({
  id: `sub_${rows.length + 1}`,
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

const subscription = {
  findUnique: async ({ where, select }: { where: { userId: string }; select?: Record<string, boolean> }) => {
    const row = rows.find((r) => r.userId === where.userId);
    return row ? pick(row, select) : null;
  },
  createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
    let count = 0;
    for (const input of data) {
      if (rows.some((r) => r.userId === input.userId)) {
        if (!skipDuplicates) throw new Error("Unique constraint failed on the fields: (`userId`)");
        continue;
      }
      rows.push(blank(input));
      count++;
    }
    return { count };
  },
  updateMany: async ({ where, data }: { where: Where; data: Row }) => {
    const hit = rows.filter((r) => matches(r, where));
    for (const row of hit) Object.assign(row, data);
    return { count: hit.length };
  },
  update: async ({ where, data }: { where: Where; data: Row }) => {
    updates.push({ where, data });
    const row = rows.find((r) => matches(r, where));
    if (!row) throw new Error("No record was found for an update.");
    Object.assign(row, data);
    return { ...row };
  },
};

mock.module("@/lib/db", () => ({ prisma: { subscription } }));
mock.module("@/server/action", () => ({ getUserId: async () => userId }));
const paystack = await import("@/lib/paystack");
mock.module("@/lib/paystack", () => ({
  ...paystack,
  fetchSubscription: async () => ({ email_token: "tok_1" }),
  cancelSubscription: async () => ({ status: true }),
}));

const { canStartTrial, getPlanStatus, getUserPlan, planStatusOf, startTrialFor } = await import("@/lib/subscription");
const { cancelSubscriptionAction } = await import("@/app/(main)/billing/actions");
const { TRIAL_DAYS } = await import("@/lib/plans");

const NOW = new Date("2027-01-10T12:00:00.000Z");
const later = (days: number) => new Date(NOW.getTime() + days * DAY);

beforeEach(() => {
  userId = "user_1";
  rows = [];
  updates = [];
});

describe("planStatusOf", () => {
  const row = (extra: Row) => blank({ userId: "user_1", ...extra }) as never;

  test("no row, or a Free row with nothing timed, is Free", () => {
    const free = { plan: "FREE", source: null, endsAt: null } as const;
    expect(planStatusOf(null, NOW)).toEqual(free);
    expect(planStatusOf(row({}), NOW)).toEqual(free);
  });

  test("a paid plan wins, whatever the timed access says", () => {
    expect(planStatusOf(row({ plan: "PRO", accessEndsAt: later(3), accessKind: "PASS" }), NOW)).toEqual({
      plan: "PRO",
      source: "subscription",
      endsAt: null,
    });
    expect(planStatusOf(row({ plan: "TEAM" }), NOW).source).toBe("subscription");
  });

  test("a trial or pass is Pro until its end, and Free from that moment", () => {
    const trial = row({ accessEndsAt: later(7), accessKind: "TRIAL" });
    expect(planStatusOf(trial, NOW)).toEqual({ plan: "PRO", source: "trial", endsAt: later(7) });
    expect(planStatusOf(trial, new Date(later(7).getTime() - 1)).plan).toBe("PRO");
    expect(planStatusOf(trial, later(7)).plan).toBe("FREE");
    expect(planStatusOf(trial, new Date(later(7).getTime() + 1))).toEqual({ plan: "FREE", source: null, endsAt: null });
    expect(planStatusOf(row({ accessEndsAt: later(30), accessKind: "PASS" }), NOW).source).toBe("pass");
  });
});

describe("startTrialFor", () => {
  test("starts a week of Pro for a user with no row yet, once", async () => {
    expect(TRIAL_DAYS).toBe(7);
    expect(await canStartTrial("user_1")).toBe(true);
    expect(await startTrialFor("user_1", NOW)).toEqual({ ok: true, endsAt: later(7) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ plan: "FREE", trialUsedAt: NOW, accessEndsAt: later(7), accessKind: "TRIAL" });
    expect(await getUserPlan("user_1")).toBe("PRO");
    expect(await canStartTrial("user_1")).toBe(false);

    expect(await startTrialFor("user_1", later(1))).toEqual({ ok: false, error: "You already have Pro." });
    expect(await startTrialFor("user_1", later(8))).toEqual({
      ok: false,
      error: "You've already had your free week of Pro.",
    });
    expect(rows[0]).toMatchObject({ trialUsedAt: NOW, accessEndsAt: later(7) });
  });

  test("two clicks at once start one trial", async () => {
    const results = await Promise.all([startTrialFor("user_1", NOW), startTrialFor("user_1", NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  test("a paying subscriber can't start one", async () => {
    rows.push(blank({ userId: "user_1", plan: "PRO", paystackSubscriptionCode: "SUB_1" }));
    expect(await canStartTrial("user_1")).toBe(false);
    expect(await startTrialFor("user_1", NOW)).toEqual({ ok: false, error: "You already have Pro." });
    expect(rows[0]).toMatchObject({ plan: "PRO", trialUsedAt: null, accessEndsAt: null });
  });

  test("not during a pass, but after one ends if they never had a trial", async () => {
    rows.push(blank({ userId: "user_1", accessEndsAt: later(10), accessKind: "PASS" }));
    expect(await startTrialFor("user_1", NOW)).toEqual({ ok: false, error: "You already have Pro." });
    expect(rows[0]).toMatchObject({ accessEndsAt: later(10), accessKind: "PASS", trialUsedAt: null });

    expect(await startTrialFor("user_1", later(10))).toEqual({ ok: true, endsAt: later(17) });
    expect(rows[0]).toMatchObject({ accessKind: "TRIAL", trialUsedAt: later(10) });
  });

  test("a former subscriber, now on Free, can have the trial", async () => {
    rows.push(blank({ userId: "user_1", plan: "FREE", cancelAtPeriodEnd: true, paystackSubscriptionCode: "SUB_1", currentPeriodEnd: later(-5) }));
    expect((await startTrialFor("user_1", NOW)).ok).toBe(true);
    expect(planStatusOf(rows[0] as never, later(1)).source).toBe("trial");
  });

  test("each user has their own", async () => {
    expect((await startTrialFor("user_1", NOW)).ok).toBe(true);
    expect((await startTrialFor("user_2", NOW)).ok).toBe(true);
    expect(rows.map((r) => r.userId)).toEqual(["user_1", "user_2"]);
  });
});

describe("a subscription ending keeps a pass", () => {
  test("cancelling only marks the subscription; a pass bought before still counts after", async () => {
    rows.push(
      blank({
        userId: "user_1",
        plan: "PRO",
        paystackSubscriptionCode: "SUB_1",
        accessEndsAt: later(20),
        accessKind: "PASS",
      }),
    );
    expect(await cancelSubscriptionAction()).toEqual({ ok: true });
    expect(updates).toEqual([{ where: { userId: "user_1" }, data: { cancelAtPeriodEnd: true } }]);

    // What subscription.disable does at the end of the paid period.
    rows[0].plan = "FREE";
    const status = await getPlanStatus("user_1");
    expect(status.plan).toBe("PRO");
    expect(status.source).toBe("pass");
  });
});
