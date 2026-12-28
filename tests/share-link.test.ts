import { beforeEach, describe, expect, mock, test } from "bun:test";
import { CHILD_LISTS } from "@/features/resume/helpers/child-rows";
import { Prisma } from "@/lib/generated/prisma";
import { fakeLimitModels, resetTables, tables } from "./fake-limit-tables";

type Row = Record<string, unknown>;

let userId = "user_1";
let resumes: Row[] = [];
let shares: Row[] = [];
let shareSelects: unknown[] = [];
/** Slugs the next creates collide with, as if another link already had them. */
let collisions = 0;

const matches = (row: Row, where: Row) => Object.entries(where).every(([k, v]) => row[k] === v);
const pick = (row: Row, select?: Record<string, unknown>) =>
  select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : { ...row };

const slugTaken = () =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed on the fields: (`slug`)", {
    code: "P2002",
    clientVersion: "test",
    meta: { target: ["slug"] },
  });

const resumeShare = {
  findUnique: async ({ where, select }: { where: Row; select?: Record<string, unknown> }) => {
    shareSelects.push(select);
    const row = shares.find((r) => matches(r, where));
    if (!row) return null;
    if (select && "resume" in select) {
      const resume = resumes.find((r) => r.id === row.resumeId)!;
      const inner = (select.resume as { select: Record<string, unknown> }).select;
      return { ...pick(row, select), resume: pick(resume, inner) };
    }
    return pick(row, select);
  },
  upsert: async ({ where, create, update, select }: { where: Row; create: Row; update: Row; select?: Record<string, unknown> }) => {
    let row = shares.find((r) => matches(r, where));
    const slug = (row ? update.slug : create.slug) as string | undefined;
    if (slug && (collisions > 0 || shares.some((r) => r.slug === slug && r !== row))) {
      collisions--;
      throw slugTaken();
    }
    if (row) Object.assign(row, update);
    else {
      row = { id: `share_${shares.length + 1}`, enabled: true, hideContact: false, viewCount: 0, lastViewedAt: null, ...create };
      shares.push(row);
    }
    return pick(row, select);
  },
  updateMany: async ({ where, data }: { where: Row; data: Row }) => {
    const rows = shares.filter((r) => matches(r, where));
    rows.forEach((r) => Object.assign(r, data));
    return { count: rows.length };
  },
  update: async ({ where, data }: { where: Row; data: { viewCount: { increment: number }; lastViewedAt: Date } }) => {
    const row = shares.find((r) => matches(r, where))!;
    row.viewCount = (row.viewCount as number) + data.viewCount.increment;
    row.lastViewedAt = data.lastViewedAt;
    return row;
  },
};

mock.module("@/lib/db", () => ({
  prisma: {
    ...fakeLimitModels,
    resume: {
      findUnique: async ({ where, select }: { where: Row; select?: Record<string, unknown> }) => {
        const row = resumes.find((r) => matches(r, where));
        return row ? pick(row, select) : null;
      },
    },
    resumeShare,
  },
}));
mock.module("@/server/action", () => ({ getUserId: async () => userId }));
mock.module("server-only", () => ({}));

const { getShare, setShareEnabled, setShareHideContact, newShareLink } = await import(
  "@/features/share/actions/share.actions"
);
const { findSharedResume, sharedResumeHtml } = await import("@/features/share/public-resume");
const { countShareView, visitorIp } = await import("@/features/share/share-views");
const { newShareSlug, isShareSlug, SHARE_SLUG_LENGTH } = await import("@/features/share/share-slug");

function storedResume(extra: Row = {}): Row {
  return {
    id: "resume_1",
    userId: "user_1",
    isDeleted: false,
    title: "My secret title",
    description: "private description",
    jobDescription: "The job I'm applying for",
    atsScore: 71,
    template: "aurora",
    colorHex: "default",
    firstName: "Ada",
    lastName: "Okafor",
    jobTitle: ["Data Analyst"],
    city: "Lagos",
    country: "Nigeria",
    phone: "+234 801 234 5678",
    email: "ada@example.com",
    photoUrl: null,
    summary: "<p>Analyst at Kuda Bank.</p>",
    ...Object.fromEntries(CHILD_LISTS.map((list) => [list, []])),
    ...extra,
  };
}

const PERSON = new Headers({ "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/141.0 Mobile", "x-real-ip": "203.0.113.7" });

beforeEach(() => {
  userId = "user_1";
  resumes = [storedResume()];
  shares = [];
  shareSelects = [];
  collisions = 0;
  resetTables();
});

describe("share slugs", () => {
  test("12 letters and digits, different every time", () => {
    const slugs = new Set(Array.from({ length: 200 }, () => newShareSlug()));
    expect(slugs.size).toBe(200);
    for (const slug of slugs) {
      expect(slug).toHaveLength(SHARE_SLUG_LENGTH);
      expect(isShareSlug(slug)).toBe(true);
    }
  });

  test("bytes that would bias the letters are skipped, not folded in", () => {
    // A first batch of only 248..255 (all skipped), then bytes 0..23, which
    // map straight onto the alphabet.
    const batches = [Uint8Array.from({ length: 24 }, (_, i) => 248 + (i % 8)), Uint8Array.from({ length: 24 }, (_, i) => i)];
    expect(newShareSlug(() => batches.shift()!)).toBe("0123456789AB");
  });

  test("anything else isn't a slug", () => {
    for (const bad of ["", "short", "0123456789ABC", "0123456789A-", "../../etc/x"]) expect(isShareSlug(bad)).toBe(false);
  });
});

describe("owner actions", () => {
  test("a resume has no link until it's turned on", async () => {
    expect(await getShare("resume_1")).toBeNull();
    const on = await setShareEnabled("resume_1", true);
    expect(on.ok).toBe(true);
    const share = on.ok ? on.data! : null;
    // Phone and email start hidden; the owner chooses to show them.
    expect(share).toMatchObject({ enabled: true, hideContact: true, viewCount: 0, lastViewedAt: null });
    expect(isShareSlug(share!.slug)).toBe(true);
    expect(shares[0]).toMatchObject({ userId: "user_1", resumeId: "resume_1" });
  });

  test("off keeps the link, and on again brings back the same address", async () => {
    const first = await setShareEnabled("resume_1", true);
    const slug = first.ok ? first.data!.slug : "";
    expect(await setShareEnabled("resume_1", false)).toMatchObject({ ok: true, data: { enabled: false, slug } });
    expect(await setShareEnabled("resume_1", true)).toMatchObject({ ok: true, data: { enabled: true, slug } });
  });

  test("turning off a link that was never made does nothing", async () => {
    expect(await setShareEnabled("resume_1", false)).toEqual({ ok: true, data: null });
    expect(shares).toEqual([]);
  });

  test("contact details can be shown or hidden once there's a link", async () => {
    expect(await setShareHideContact("resume_1", false)).toEqual({ ok: false, error: "Turn the link on first." });
    await setShareEnabled("resume_1", true);
    expect(await setShareHideContact("resume_1", false)).toMatchObject({ ok: true, data: { hideContact: false } });
    expect(await setShareHideContact("resume_1", true)).toMatchObject({ ok: true, data: { hideContact: true } });
  });

  test("a new link replaces the address, turns it on and starts the views again", async () => {
    const first = await setShareEnabled("resume_1", true);
    const old = first.ok ? first.data!.slug : "";
    Object.assign(shares[0], { enabled: false, viewCount: 9, lastViewedAt: new Date() });
    const next = await newShareLink("resume_1");
    expect(next).toMatchObject({ ok: true, data: { enabled: true, viewCount: 0, lastViewedAt: null } });
    expect(next.ok && next.data.slug).not.toBe(old);
    expect(await findSharedResume(old)).toBeNull();
  });

  test("a slug that's already taken is replaced by another", async () => {
    collisions = 2;
    expect((await setShareEnabled("resume_1", true)).ok).toBe(true);
    expect(shares).toHaveLength(1);
  });

  test("another user's resume, or a deleted one, is not found", async () => {
    userId = "user_2";
    await expect(setShareEnabled("resume_1", true)).rejects.toThrow("Resume not found");
    await expect(getShare("resume_1")).rejects.toThrow("Resume not found");
    userId = "user_1";
    resumes = [storedResume({ isDeleted: true })];
    await expect(newShareLink("resume_1")).rejects.toThrow("Resume not found");
    expect(shares).toEqual([]);
  });

  test("on and off must be true or false", async () => {
    expect((await setShareEnabled("resume_1", "yes" as never)).ok).toBe(false);
    expect((await setShareHideContact("resume_1", 1 as never)).ok).toBe(false);
  });
});

describe("the shared resume", () => {
  const share = async (extra: Row = {}) => {
    const made = await setShareEnabled("resume_1", true);
    Object.assign(shares[0], extra);
    return made.ok ? made.data!.slug : "";
  };

  test("unknown, malformed, turned off and deleted links all come back the same", async () => {
    const slug = await share();
    expect(await findSharedResume("0123456789AB")).toBeNull();
    const lookups = shareSelects.length;
    expect(await findSharedResume("not a slug")).toBeNull();
    expect(shareSelects.length).toBe(lookups); // no query for a malformed slug
    shares[0].enabled = false;
    expect(await findSharedResume(slug)).toBeNull();
    shares[0].enabled = true;
    resumes[0].isDeleted = true;
    expect(await findSharedResume(slug)).toBeNull();
  });

  test("only what's printed is read, never the owner's private fields", async () => {
    const slug = await share({ hideContact: false });
    const shared = await findSharedResume(slug);
    expect(shared!.resume).toMatchObject({ firstName: "Ada", email: "ada@example.com" });
    const select = shareSelects.at(-1) as { resume: { select: Record<string, unknown> } };
    for (const field of ["userId", "jobDescription", "atsScore", "title", "description", "coverLetter", "applications", "share"]) {
      expect(select.resume.select).not.toHaveProperty(field);
      expect(shared!.resume).not.toHaveProperty(field);
    }
    expect(shared!.resume).not.toHaveProperty("isDeleted");
  });

  test("hidden contact details (the default) are missing from the markup, not just from the screen", async () => {
    const slug = await share();
    const shared = await findSharedResume(slug);
    expect(shared!.resume).toMatchObject({ phone: null, email: null });
    const html = await sharedResumeHtml(shared!.resume);
    expect(html).toContain("Ada");
    expect(html).toContain("Analyst at Kuda Bank.");
    for (const secret of ["ada@example.com", "801 234 5678", "My secret title", "The job I'm applying for"]) {
      expect(html).not.toContain(secret);
    }
  });

  test("shown contact details are printed", async () => {
    const html = await sharedResumeHtml((await findSharedResume(await share({ hideContact: false })))!.resume);
    expect(html).toContain("ada@example.com");
    expect(html).toContain("801 234 5678");
  });
});

describe("view counting", () => {
  const theShare = { id: "share_1", userId: "user_1", slug: "0123456789AB" };
  beforeEach(() => {
    shares = [{ ...theShare, resumeId: "resume_1", enabled: true, viewCount: 0, lastViewedAt: null }];
  });

  test("a person's view counts once a clock hour", async () => {
    expect(await countShareView(theShare, { headers: PERSON, viewerId: null })).toBe(true);
    expect(await countShareView(theShare, { headers: PERSON, viewerId: null })).toBe(false);
    const other = new Headers(PERSON);
    other.set("x-real-ip", "198.51.100.4");
    expect(await countShareView(theShare, { headers: other, viewerId: "user_9" })).toBe(true);
    expect(shares[0].viewCount).toBe(2);
    expect(shares[0].lastViewedAt).toBeInstanceOf(Date);
  });

  test("the owner, link previews, bots and scripts don't count", async () => {
    expect(await countShareView(theShare, { headers: PERSON, viewerId: "user_1" })).toBe(false);
    for (const agent of ["WhatsApp/2.23.20.0 A", "facebookexternalhit/1.1", "Googlebot/2.1", "curl/8.5.0", "Mozilla/5.0 HeadlessChrome/141.0", ""]) {
      const headers = new Headers({ "user-agent": agent, "x-real-ip": "192.0.2.1" });
      expect(await countShareView(theShare, { headers, viewerId: null })).toBe(false);
    }
    expect(shares[0].viewCount).toBe(0);
    expect(tables.rateLimit).toEqual([]);
  });

  test("the visitor's IP is the one Vercel saw", () => {
    expect(visitorIp(new Headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" }))).toBe("203.0.113.7");
    expect(visitorIp(new Headers({ "x-forwarded-for": " 203.0.113.9 , 10.0.0.1" }))).toBe("203.0.113.9");
    expect(visitorIp(new Headers())).toBeNull();
  });
});
