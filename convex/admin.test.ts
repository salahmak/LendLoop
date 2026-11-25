import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { addDays, today } from "./lib/dates";
import { claims, errorCode, newTest } from "./testing.helpers";

const PAGE = { numItems: 50, cursor: null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("ADMIN_EMAILS", "priya@example.com");
  vi.stubEnv("N8N_WEBHOOK_URL", "http://n8n.test/webhook/lendloop-events");
  vi.stubEnv("CONVEX_TO_N8N_SECRET", "unused");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 202 })),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const t = newTest();
  const [sam, ana, priya] = ["sam", "ana", "priya"].map((n) => t.withIdentity(claims(n)));
  for (const who of [sam, ana, priya]) await who.mutation(api.users.syncMe, {});
  const toolId = await sam.mutation(api.tools.createTool, {
    name: "Drill",
    category: "power_tools",
    condition: "Good",
    description: "Two batteries.",
  });
  const loanId = await ana.mutation(api.loans.requestLoan, {
    toolId,
    start: addDays(today(), 1),
    end: addDays(today(), 2),
    note: "Back door is open",
  });
  return { t, sam, ana, priya, toolId, loanId };
}

describe("admin pages (R14, R16, R28, R34, R35)", () => {
  test("every admin query rejects a non-admin", async () => {
    const { sam } = await setup();
    for (const call of [
      sam.query(api.admin.allLoans, { paginationOpts: PAGE }),
      sam.query(api.admin.failedDeliveries, {}),
      sam.query(api.admin.workflowFailures, {}),
      sam.query(api.admin.auditLog, { paginationOpts: PAGE }),
      sam.query(api.admin.listMembers, {}),
    ]) {
      expect(await errorCode(call)).toBe("FORBIDDEN");
    }
  });

  test("all loans lists every loan with status, without the handover note", async () => {
    const { priya } = await setup();
    const { page } = await priya.query(api.admin.allLoans, { paginationOpts: PAGE });
    expect(page).toEqual([
      expect.objectContaining({ toolName: "Drill", status: "requested", isOverdue: false }),
    ]);
    expect(page[0]).not.toHaveProperty("note");
  });

  test("failed deliveries lists only failed ones, with recipient, channel and code", async () => {
    const { t, priya } = await setup();
    expect(await priya.query(api.admin.failedDeliveries, {})).toEqual([]);
    await t.run(async (ctx) => {
      const [d] = await ctx.db.query("deliveries").collect();
      await ctx.db.patch(d._id, { status: "failed", errorCode: "CHANNEL_UNREACHABLE" });
    });
    expect(await priya.query(api.admin.failedDeliveries, {})).toEqual([
      expect.objectContaining({
        type: "loan_requested",
        toolName: "Drill",
        recipientFirstName: "Sam",
        channel: "email",
        errorCode: "CHANNEL_UNREACHABLE",
      }),
    ]);
  });

  test("the audit log has role grants, trusted lender changes and removals with actor and time", async () => {
    const { sam, priya, toolId } = await setup();
    const samId = (await sam.query(api.users.me, {}))!.userId;
    await priya.mutation(api.admin.setTrustedLender, { userId: samId, trusted: true });
    await priya.mutation(api.tools.adminRemoveTool, { toolId });
    const { page } = await priya.query(api.admin.auditLog, { paginationOpts: PAGE });
    expect(page.map((e) => e.text)).toEqual([
      "Priya removed Drill, listed by Sam",
      "Priya marked Sam as a trusted lender",
      "Priya became an admin",
    ]);
    expect(page.every((e) => typeof e.at === "number")).toBe(true);
  });

  test("members show how many tools each one lends", async () => {
    const { priya } = await setup();
    const members = await priya.query(api.admin.listMembers, {});
    expect(members.find((m) => m.firstName === "Sam")).toMatchObject({ toolCount: 1 });
  });
});
