import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { claims, errorCode, newTest } from "./testing.helpers";

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "priya@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const drill = {
  name: "Drill",
  category: "power_tools" as const,
  condition: "Good",
  description: "Two batteries.",
};

async function setup() {
  const t = newTest();
  const ana = t.withIdentity(claims("ana"));
  const sam = t.withIdentity(claims("sam"));
  const priya = t.withIdentity(claims("priya"));
  const anaId = (await ana.mutation(api.users.syncMe, {})).userId;
  const samId = (await sam.mutation(api.users.syncMe, {})).userId;
  await priya.mutation(api.users.syncMe, {});
  return { t, ana, sam, priya, anaId, samId };
}

async function addLoan(
  t: ReturnType<typeof newTest>,
  toolId: Id<"tools">,
  lenderId: Id<"users">,
  borrowerId: Id<"users">,
  status: "approved" | "picked_up" | "requested",
) {
  await t.run(async (ctx) => {
    const tool = (await ctx.db.get(toolId))!;
    await ctx.db.insert("loans", {
      neighborhoodId: tool.neighborhoodId,
      toolId,
      lenderId,
      borrowerId,
      start: "2030-01-01",
      end: "2030-01-03",
      status,
      updatedAt: Date.now(),
    });
  });
}

describe("public available tools (R1)", () => {
  test("returns only name and category", async () => {
    const { t, sam } = await setup();
    await sam.mutation(api.tools.createTool, drill);
    expect(await t.query(api.tools.publicAvailableTools, {})).toEqual([
      { name: "Drill", category: "power_tools", photoUrl: null },
    ]);
  });

  test("excludes soft-deleted tools and tools out on loan", async () => {
    const { t, sam, samId, anaId } = await setup();
    const deleted = await sam.mutation(api.tools.createTool, { ...drill, name: "Old" });
    const lent = await sam.mutation(api.tools.createTool, { ...drill, name: "Lent" });
    await sam.mutation(api.tools.createTool, { ...drill, name: "Free" });
    await t.run((ctx) => ctx.db.patch(deleted, { deletedAt: Date.now() }));
    await addLoan(t, lent, samId, anaId, "picked_up");
    const names = (await t.query(api.tools.publicAvailableTools, {})).map((r) => r.name);
    expect(names).toEqual(["Free"]);
  });

  test("lists the seeded tools", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    const t = newTest();
    await t.mutation(internal.seed.run, {});
    // Eight seeded tools, one of them (the circular saw) picked up.
    const names = (await t.query(api.tools.publicAvailableTools, {})).map((r) => r.name);
    expect(names).toHaveLength(7);
    expect(names).not.toContain("Circular saw");
  });
});

describe("listings (R5, R6)", () => {
  test("a member lists a tool with a valid category", async () => {
    const { sam } = await setup();
    await sam.mutation(api.tools.createTool, { ...drill, name: "  Drill  " });
    const [row] = await sam.query(api.tools.listTools, {});
    expect(row).toMatchObject({
      name: "Drill",
      ownerFirstName: "Sam",
      isMine: true,
      status: "available",
      booked: [],
    });
  });

  test("an unknown category or empty name is rejected", async () => {
    const { sam } = await setup();
    await expect(
      sam.mutation(api.tools.createTool, { ...drill, category: "boats" as "garden" }),
    ).rejects.toThrow();
    expect(await errorCode(sam.mutation(api.tools.createTool, { ...drill, name: " " }))).toBe(
      "INVALID_INPUT",
    );
  });

  test("only the owner can edit a listing", async () => {
    const { ana, sam } = await setup();
    const toolId = await sam.mutation(api.tools.createTool, drill);
    expect(
      await errorCode(ana.mutation(api.tools.updateTool, { toolId, ...drill, name: "Mine" })),
    ).toBe("FORBIDDEN");
    await sam.mutation(api.tools.updateTool, { toolId, ...drill, name: "Drill 18V" });
    expect((await ana.query(api.tools.listTools, {}))[0]).toMatchObject({
      name: "Drill 18V",
      isMine: false,
    });
  });

  test("filters by category and by trusted lenders", async () => {
    const { ana, sam, priya, samId } = await setup();
    await sam.mutation(api.tools.createTool, drill);
    await ana.mutation(api.tools.createTool, { ...drill, name: "Rake", category: "garden" });
    await priya.mutation(api.admin.setTrustedLender, { userId: samId, trusted: true });

    const garden = await ana.query(api.tools.listTools, { category: "garden" });
    expect(garden.map((r) => r.name)).toEqual(["Rake"]);
    const trusted = await ana.query(api.tools.listTools, { trustedOnly: true });
    expect(trusted.map((r) => [r.name, r.ownerTrusted])).toEqual([["Drill", true]]);
  });

  test("shows booked dates and on-loan status, ignoring pending requests", async () => {
    const { t, ana, sam, samId, anaId } = await setup();
    const toolId = await sam.mutation(api.tools.createTool, drill);
    await addLoan(t, toolId, samId, anaId, "requested");
    expect((await ana.query(api.tools.listTools, {}))[0].booked).toEqual([]);

    await addLoan(t, toolId, samId, anaId, "picked_up");
    expect((await ana.query(api.tools.listTools, {}))[0]).toMatchObject({
      status: "on_loan",
      booked: [{ start: "2030-01-01", end: "2030-01-03" }],
    });
  });

  test("signed-out callers cannot list member data", async () => {
    const { t } = await setup();
    expect(await errorCode(t.query(api.tools.listTools, {}))).toBe("UNAUTHENTICATED");
  });
});
