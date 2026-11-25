import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { addDays, today } from "./lib/dates";
import { claims, newTest } from "./testing.helpers";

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

/** Sam lends a drill to Ana: requested, approved. */
async function setup() {
  const t = newTest();
  const [sam, ana, lee, priya] = ["sam", "ana", "lee", "priya"].map((n) =>
    t.withIdentity(claims(n)),
  );
  for (const who of [sam, ana, lee, priya]) await who.mutation(api.users.syncMe, {});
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
  });
  vi.advanceTimersByTime(1000);
  await sam.mutation(api.loans.approve, { loanId });
  return { t, sam, ana, lee, priya, loanId };
}

describe("loan activity (R33)", () => {
  test("shows status changes and messages, newest first, relative to the viewer", async () => {
    const { sam, loanId } = await setup();
    const items = await sam.query(api.activity.loanActivity, { loanId });
    expect(items!.map((i) => i.text)).toEqual([
      "Notifying Ana by email…",
      "You approved the request",
      "Notifying you by email…",
      expect.stringMatching(/^Ana asked for /),
    ]);
  });

  test("a sent overdue reminder reads as sent, with its time", async () => {
    const { t, ana, loanId } = await setup();
    const reminderAt = await t.run(async (ctx) => {
      const loan = (await ctx.db.get(loanId))!;
      const eventId = await ctx.db.insert("events", {
        neighborhoodId: loan.neighborhoodId,
        type: "overdue_reminder",
        loanId,
        toolId: loan.toolId,
      });
      await ctx.db.insert("deliveries", {
        neighborhoodId: loan.neighborhoodId,
        eventId,
        recipientId: loan.borrowerId,
        channel: "email",
        status: "sent",
        attempt: 1,
        updatedAt: 12345,
      });
      return 12345;
    });
    const items = await ana.query(api.activity.loanActivity, { loanId });
    expect(items).toContainEqual(
      expect.objectContaining({
        text: "Overdue reminder sent to you by email",
        at: reminderAt,
        tone: "ok",
      }),
    );
  });

  test("a third member cannot read it; a borrower sees no error codes, an admin does", async () => {
    const { t, ana, lee, priya, loanId } = await setup();
    await t.run(async (ctx) => {
      for (const d of await ctx.db.query("deliveries").collect()) {
        await ctx.db.patch(d._id, { status: "failed", errorCode: "CHANNEL_REJECTED" });
      }
    });
    expect(await lee.query(api.activity.loanActivity, { loanId })).toBeNull();
    const forAna = await ana.query(api.activity.loanActivity, { loanId });
    expect(forAna!.some((i) => i.code)).toBe(false);
    expect(forAna).toContainEqual(
      expect.objectContaining({ text: "Couldn't notify you by email" }),
    );
    const forPriya = await priya.query(api.activity.loanActivity, { loanId });
    expect(forPriya).toContainEqual(expect.objectContaining({ code: "CHANNEL_REJECTED" }));
  });

  test("an admin removed from ADMIN_EMAILS loses access at once, before signing in again", async () => {
    const { priya, loanId } = await setup();
    vi.stubEnv("ADMIN_EMAILS", "");
    expect(await priya.query(api.activity.loanActivity, { loanId })).toBeNull();
  });
});
