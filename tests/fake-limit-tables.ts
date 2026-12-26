/**
 * An in-memory stand-in for the two Prisma models the limits use
 * (`rateLimit` and `usageRecord`). Each statement runs atomically after a
 * random delay, so parallel calls interleave the way they do against
 * Postgres, where each UPDATE locks its row and re-checks its WHERE.
 */
type Row = Record<string, unknown> & { count: number };
type Where = Record<string, unknown>;
type Model = "rateLimit" | "usageRecord";

const UNIQUE: Record<Model, string[]> = {
  rateLimit: ["key", "windowStart"],
  usageRecord: ["userId", "feature", "periodStart"],
};

export const tables: Record<Model, Row[]> = { rateLimit: [], usageRecord: [] };
export const calls = { deleteMany: 0 };

export function resetTables() {
  tables.rateLimit = [];
  tables.usageRecord = [];
  calls.deleteMany = 0;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
const value = (v: unknown) => (v instanceof Date ? v.getTime() : v);

function matches(row: Row, where: Where) {
  return Object.entries(where).every(([field, condition]) => {
    if (condition && typeof condition === "object" && !(condition instanceof Date)) {
      const c = condition as { lt?: unknown; gt?: unknown };
      if ("lt" in c) return (value(row[field]) as number) < (value(c.lt) as number);
      if ("gt" in c) return (value(row[field]) as number) > (value(c.gt) as number);
    }
    return value(row[field]) === value(condition);
  });
}

function model(name: Model) {
  return {
    updateMany: async ({ where, data }: { where: Where; data: { count: { increment?: number; decrement?: number } } }) => {
      await tick();
      let count = 0;
      for (const row of tables[name]) {
        if (!matches(row, where)) continue;
        row.count += (data.count.increment ?? 0) - (data.count.decrement ?? 0);
        count++;
      }
      return { count };
    },
    createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
      await tick();
      let count = 0;
      for (const item of data) {
        const duplicate = tables[name].some((row) =>
          UNIQUE[name].every((field) => value(row[field]) === value(item[field])),
        );
        if (duplicate) {
          if (!skipDuplicates) throw new Error("Unique constraint failed");
          continue;
        }
        tables[name].push({ ...item });
        count++;
      }
      return { count };
    },
    deleteMany: async ({ where }: { where: Where }) => {
      calls.deleteMany++;
      const before = tables[name].length;
      tables[name] = tables[name].filter((row) => !matches(row, where));
      return { count: before - tables[name].length };
    },
  };
}

export const fakeLimitModels = { rateLimit: model("rateLimit"), usageRecord: model("usageRecord") };
