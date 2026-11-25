import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { claims, newTest } from "./testing.helpers";

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "priya@example.com,priya+clerk_test@example.com");
  vi.stubEnv("DEMO_MODE", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("syncMe (R2, KTD4)", () => {
  test("a new identity gets one user and one user membership in the default neighborhood", async () => {
    const t = newTest();
    await t.withIdentity(claims("ana")).mutation(api.users.syncMe, {});
    const { users, memberships, neighborhoods } = await t.run(async (ctx) => ({
      users: await ctx.db.query("users").collect(),
      memberships: await ctx.db.query("memberships").collect(),
      neighborhoods: await ctx.db.query("neighborhoods").collect(),
    }));
    expect(users).toHaveLength(1);
    expect(neighborhoods).toHaveLength(1);
    expect(neighborhoods[0].isDefault).toBe(true);
    expect(memberships).toEqual([
      expect.objectContaining({
        userId: users[0]._id,
        neighborhoodId: neighborhoods[0]._id,
        role: "user",
      }),
    ]);
  });

  test("syncing twice creates no duplicates", async () => {
    const t = newTest();
    const ana = t.withIdentity(claims("ana"));
    await ana.mutation(api.users.syncMe, {});
    await ana.mutation(api.users.syncMe, {});
    const counts = await t.run(async (ctx) => ({
      users: (await ctx.db.query("users").collect()).length,
      memberships: (await ctx.db.query("memberships").collect()).length,
    }));
    expect(counts).toEqual({ users: 1, memberships: 1 });
  });

  test("a verified allow-listed email becomes admin with a role event", async () => {
    const t = newTest();
    const result = await t.withIdentity(claims("priya")).mutation(api.users.syncMe, {});
    expect(result.role).toBe("admin");
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events).toEqual([
      expect.objectContaining({ type: "role_granted", subjectUserId: result.userId }),
    ]);
  });

  test("an allow-listed but unverified email stays user", async () => {
    const t = newTest();
    const result = await t
      .withIdentity(claims("priya", { emailVerified: false }))
      .mutation(api.users.syncMe, {});
    expect(result.role).toBe("user");
  });

  test("the next sync after de-listing persists the demotion with a role event", async () => {
    const t = newTest();
    const priya = t.withIdentity(claims("priya"));
    await priya.mutation(api.users.syncMe, {});
    vi.stubEnv("ADMIN_EMAILS", "");
    const result = await priya.mutation(api.users.syncMe, {});
    expect(result.role).toBe("user");
    const types = (await t.run((ctx) => ctx.db.query("events").collect())).map((e) => e.type);
    expect(types).toEqual(["role_granted", "role_revoked"]);
  });

  test("a missing first name falls back to a neutral name, and a later one updates it", async () => {
    const t = newTest();
    const noName = await t
      .withIdentity(claims("ana", { givenName: undefined }))
      .mutation(api.users.syncMe, {});
    expect(noName.firstName).toBe("Neighbor");
    const named = await t.withIdentity(claims("ana")).mutation(api.users.syncMe, {});
    expect(named.firstName).toBe("Ana");
  });
});

describe("seed and demo linking (KTD18, R41)", () => {
  const samTest = claims("sam", { email: "sam+clerk_test@example.com", subject: "user_real_sam" });

  test("running the seed twice creates one neighborhood, one tool set, and one overdue loan", async () => {
    const t = newTest();
    expect(await t.mutation(internal.seed.run, {})).toBe("seeded");
    expect(await t.mutation(internal.seed.run, {})).toBe("already seeded");
    const data = await t.run(async (ctx) => ({
      neighborhoods: await ctx.db.query("neighborhoods").collect(),
      tools: await ctx.db.query("tools").collect(),
      loans: await ctx.db.query("loans").collect(),
    }));
    expect(data.neighborhoods).toHaveLength(1);
    expect(data.tools).toHaveLength(8);
    const today = new Date().toISOString().slice(0, 10);
    const overdue = data.loans.filter((l) => l.status === "picked_up" && l.end < today);
    expect(overdue).toHaveLength(1);
  });

  test("with demo mode on, a verified Clerk test email links to the seeded member and keeps their listings", async () => {
    const t = newTest();
    await t.mutation(internal.seed.run, {});
    const result = await t.withIdentity(samTest).mutation(api.users.syncMe, {});
    const sam = await t.run(async (ctx) => {
      const user = await ctx.db.get(result.userId);
      const tools = await ctx.db
        .query("tools")
        .withIndex("by_owner", (q) => q.eq("ownerId", result.userId))
        .collect();
      return { user, tools };
    });
    expect(sam.user).toMatchObject({ subject: "user_real_sam", isSeed: true });
    expect(sam.tools).toHaveLength(2);
    expect(result.trustedLender).toBe(true);
  });

  test("with demo mode off, nothing is seeded and a sign-in links nothing", async () => {
    vi.stubEnv("DEMO_MODE", "false");
    const t = newTest();
    expect(await t.mutation(internal.seed.run, {})).toBe("demo mode off");
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toEqual([]);
    const result = await t.withIdentity(samTest).mutation(api.users.syncMe, {});
    const user = await t.run((ctx) => ctx.db.get(result.userId));
    expect(user?.isSeed).toBeUndefined();
  });

  test("an unverified Clerk test email is never linked", async () => {
    const t = newTest();
    await t.mutation(internal.seed.run, {});
    const result = await t
      .withIdentity({ ...samTest, emailVerified: false })
      .mutation(api.users.syncMe, {});
    const user = await t.run((ctx) => ctx.db.get(result.userId));
    expect(user?.isSeed).toBeUndefined();
  });

  test("a verified non-test email matching a seed member is never linked", async () => {
    const t = newTest();
    await t.mutation(internal.seed.run, {});
    await t.run((ctx) =>
      ctx.db.insert("users", { firstName: "Lee", email: "lee@example.com", isSeed: true }),
    );
    const result = await t.withIdentity(claims("lee")).mutation(api.users.syncMe, {});
    const user = await t.run((ctx) => ctx.db.get(result.userId));
    expect(user?.isSeed).toBeUndefined();
  });

  test("a seed member already linked is never relinked to another subject", async () => {
    const t = newTest();
    await t.mutation(internal.seed.run, {});
    const first = await t.withIdentity(samTest).mutation(api.users.syncMe, {});
    const second = await t
      .withIdentity({ ...samTest, subject: "user_other" })
      .mutation(api.users.syncMe, {});
    expect(second.userId).not.toBe(first.userId);
    const original = await t.run((ctx) => ctx.db.get(first.userId));
    expect(original?.subject).toBe("user_real_sam");
  });

  test("the seeded admin signing in keeps admin without a duplicate role event", async () => {
    const t = newTest();
    await t.mutation(internal.seed.run, {});
    const priya = claims("priya", { email: "priya+clerk_test@example.com" });
    const result = await t.withIdentity(priya).mutation(api.users.syncMe, {});
    expect(result.role).toBe("admin");
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events).toHaveLength(0);
  });
});
