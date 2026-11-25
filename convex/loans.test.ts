import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, today } from "./lib/dates";
import { claims, errorCode, newTest } from "./testing.helpers";

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "priya@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const day = (n: number) => addDays(today(), n);

/** Sam owns a drill; Ana, Lee and admin Priya are neighbors. */
async function setup() {
  const t = newTest();
  const sam = t.withIdentity(claims("sam"));
  const ana = t.withIdentity(claims("ana"));
  const lee = t.withIdentity(claims("lee"));
  const priya = t.withIdentity(claims("priya"));
  for (const m of [sam, ana, lee, priya]) await m.mutation(api.users.syncMe, {});
  const toolId = await sam.mutation(api.tools.createTool, {
    name: "Drill",
    category: "power_tools",
    condition: "Good",
    description: "Two batteries.",
  });
  const request = (
    who: typeof ana,
    start: number,
    end: number,
    note?: string,
  ): Promise<Id<"loans">> =>
    who.mutation(api.loans.requestLoan, { toolId, start: day(start), end: day(end), note });
  const statusOf = (loanId: Id<"loans">) =>
    t.run(async (ctx) => (await ctx.db.get(loanId))!.status);
  const events = () => t.run((ctx) => ctx.db.query("events").collect());
  return { t, sam, ana, lee, priya, toolId, request, statusOf, events };
}

describe("requesting a loan (R9)", () => {
  test("the happy path: request, approve, pick up, return", async () => {
    const { sam, ana, request, statusOf, events } = await setup();
    const loanId = await request(ana, 1, 3, "After 6pm?");
    await sam.mutation(api.loans.approve, { loanId });
    await sam.mutation(api.loans.markPickedUp, { loanId });
    await sam.mutation(api.loans.markReturned, { loanId });
    expect(await statusOf(loanId)).toBe("returned");
    const loanEvents = (await events()).filter((e) => e.loanId === loanId);
    expect(loanEvents.map((e) => e.type)).toEqual([
      "loan_requested",
      "loan_approved",
      "loan_picked_up",
      "loan_returned",
    ]);
  });

  test("AE1: a request overlapping a picked-up loan is rejected", async () => {
    const { sam, ana, lee, request } = await setup();
    const loanId = await request(lee, 0, 4);
    await sam.mutation(api.loans.approve, { loanId });
    await sam.mutation(api.loans.markPickedUp, { loanId });
    expect(await errorCode(request(ana, 3, 6))).toBe("CONFLICT");
    // Sharing only the boundary day still overlaps.
    expect(await errorCode(request(ana, 4, 6))).toBe("CONFLICT");
    await request(ana, 5, 6);
  });

  test("dates must not start in the past or end before they start", async () => {
    const { ana, request } = await setup();
    expect(await errorCode(request(ana, -1, 2))).toBe("INVALID_INPUT");
    expect(await errorCode(request(ana, 3, 2))).toBe("INVALID_INPUT");
    await request(ana, 0, 0);
  });

  test("you cannot request your own or a deleted tool", async () => {
    const { sam, ana, request, toolId } = await setup();
    expect(await errorCode(request(sam, 1, 2))).toBe("INVALID_INPUT");
    await sam.mutation(api.tools.deleteTool, { toolId });
    expect(await errorCode(request(ana, 1, 2))).toBe("NOT_FOUND");
  });

  test("the note is limited to 280 characters", async () => {
    const { ana, request } = await setup();
    expect(await errorCode(request(ana, 1, 2, "x".repeat(281)))).toBe("INVALID_INPUT");
  });
});

describe("approving and the other actions (R11, R12)", () => {
  test("AE2: approving one of two overlapping requests auto-declines the other", async () => {
    const { sam, ana, lee, request, statusOf, events } = await setup();
    const anas = await request(ana, 1, 3);
    const lees = await request(lee, 2, 4);
    const later = await request(lee, 5, 6);
    await sam.mutation(api.loans.approve, { loanId: anas });
    expect(await statusOf(lees)).toBe("declined");
    expect(await statusOf(later)).toBe("requested");
    const auto = (await events()).filter((e) => e.type === "loan_auto_declined");
    expect(auto.map((e) => e.loanId)).toEqual([lees]);
    expect(auto[0].actorId).toBeUndefined();
  });

  test("approval fails if an overlapping loan was approved after the request", async () => {
    const { t, sam, ana, lee, request, statusOf } = await setup();
    const anas = await request(ana, 1, 3);
    const lees = await request(lee, 2, 4);
    // Simulate a race the auto-decline did not catch.
    await t.run((ctx) => ctx.db.patch(lees, { status: "approved" }));
    expect(await errorCode(sam.mutation(api.loans.approve, { loanId: anas }))).toBe("CONFLICT");
    expect(await statusOf(anas)).toBe("requested");
  });

  test("AE4: a non-owner calling approve directly is rejected", async () => {
    const { ana, lee, request } = await setup();
    const loanId = await request(ana, 1, 3);
    expect(await errorCode(ana.mutation(api.loans.approve, { loanId }))).toBe("FORBIDDEN");
    expect(await errorCode(lee.mutation(api.loans.approve, { loanId }))).toBe("FORBIDDEN");
  });

  test("the borrower cancels a request; the lender declines instead", async () => {
    const { sam, ana, request, statusOf } = await setup();
    const loanId = await request(ana, 1, 3);
    expect(await errorCode(sam.mutation(api.loans.cancel, { loanId }))).toBe("FORBIDDEN");
    await ana.mutation(api.loans.cancel, { loanId });
    expect(await statusOf(loanId)).toBe("cancelled");
  });

  test("either party cancels an approved loan; nobody cancels a picked-up one", async () => {
    const { sam, ana, request, statusOf } = await setup();
    const first = await request(ana, 1, 2);
    await sam.mutation(api.loans.approve, { loanId: first });
    await sam.mutation(api.loans.cancel, { loanId: first });
    expect(await statusOf(first)).toBe("cancelled");

    const second = await request(ana, 3, 4);
    await sam.mutation(api.loans.approve, { loanId: second });
    await sam.mutation(api.loans.markPickedUp, { loanId: second });
    expect(await errorCode(ana.mutation(api.loans.cancel, { loanId: second }))).toBe("CONFLICT");
    expect(await errorCode(sam.mutation(api.loans.cancel, { loanId: second }))).toBe("CONFLICT");
  });
});

describe("loan views (R13, R14, R39)", () => {
  test("lender and borrower see the loan and its note; a third member does not", async () => {
    const { sam, ana, lee, request } = await setup();
    await request(ana, 1, 3, "After 6pm?");
    expect(await sam.query(api.loans.incomingRequests, {})).toEqual([
      expect.objectContaining({ borrowerFirstName: "Ana", note: "After 6pm?" }),
    ]);
    expect(await ana.query(api.loans.myRequests, {})).toEqual([
      expect.objectContaining({ lenderFirstName: "Sam", note: "After 6pm?" }),
    ]);
    expect(await lee.query(api.loans.incomingRequests, {})).toEqual([]);
    expect(await lee.query(api.loans.myRequests, {})).toEqual([]);
    expect(JSON.stringify(await lee.query(api.tools.listTools, {}))).not.toContain("6pm");
  });

  test("a picked-up loan past its end date shows as overdue", async () => {
    const { t, sam, ana, request } = await setup();
    const loanId = await request(ana, 0, 1);
    await sam.mutation(api.loans.approve, { loanId });
    await sam.mutation(api.loans.markPickedUp, { loanId });
    const [listing] = await sam.query(api.loans.myListingsWithLoans, {});
    expect(listing.currentLoan).toMatchObject({ isOverdue: false });

    await t.run((ctx) => ctx.db.patch(loanId, { start: day(-4), end: day(-1) }));
    const [after] = await sam.query(api.loans.myListingsWithLoans, {});
    expect(after.currentLoan).toMatchObject({ status: "picked_up", isOverdue: true });
  });

  test("an auto-declined request says why it closed", async () => {
    const { sam, ana, lee, request } = await setup();
    const anas = await request(ana, 1, 3);
    await request(lee, 2, 4);
    await sam.mutation(api.loans.approve, { loanId: anas });
    const [lees] = await lee.query(api.loans.myRequests, {});
    expect(lees).toMatchObject({ status: "declined", closedBy: "loan_auto_declined" });
  });
});

describe("deleting and removing listings (R7, R8)", () => {
  test("AE3: owner delete is blocked by a picked-up loan, naming it", async () => {
    const { sam, ana, request, toolId } = await setup();
    const loanId = await request(ana, 0, 2);
    await sam.mutation(api.loans.approve, { loanId });
    await sam.mutation(api.loans.markPickedUp, { loanId });
    const error = await sam.mutation(api.tools.deleteTool, { toolId }).catch((e) => e);
    expect(error.data).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("Ana") });
  });

  test("owner delete with only pending requests declines each and hides the tool", async () => {
    const { sam, ana, lee, request, statusOf, events, toolId } = await setup();
    const anas = await request(ana, 1, 2);
    const lees = await request(lee, 3, 4);
    await sam.mutation(api.tools.deleteTool, { toolId });
    expect([await statusOf(anas), await statusOf(lees)]).toEqual(["declined", "declined"]);
    const deleted = (await events()).filter((e) => e.type === "tool_deleted");
    expect(deleted.map((e) => e.loanId).sort()).toEqual([anas, lees].sort());
    expect(await ana.query(api.tools.listTools, {})).toEqual([]);
  });

  test("only the owner can delete; only an admin can remove", async () => {
    const { sam, ana, toolId } = await setup();
    expect(await errorCode(ana.mutation(api.tools.deleteTool, { toolId }))).toBe("FORBIDDEN");
    expect(await errorCode(sam.mutation(api.tools.adminRemoveTool, { toolId }))).toBe("FORBIDDEN");
  });

  test("AE3: admin removal hides the tool; the picked-up loan can still be returned", async () => {
    const { sam, ana, priya, request, statusOf, toolId } = await setup();
    const loanId = await request(ana, 0, 2);
    await sam.mutation(api.loans.approve, { loanId });
    await sam.mutation(api.loans.markPickedUp, { loanId });
    await priya.mutation(api.tools.adminRemoveTool, { toolId });
    expect(await ana.query(api.tools.listTools, {})).toEqual([]);
    expect(await statusOf(loanId)).toBe("picked_up");
    await sam.mutation(api.loans.markReturned, { loanId });
    expect(await statusOf(loanId)).toBe("returned");
  });

  test("AE9: admin removal declines pending, cancels approved, one event per person", async () => {
    const { sam, ana, lee, priya, request, statusOf, events, toolId } = await setup();
    const anas = await request(ana, 1, 2);
    await sam.mutation(api.loans.approve, { loanId: anas });
    const lees = await request(lee, 3, 4);
    await priya.mutation(api.tools.adminRemoveTool, { toolId });

    expect(await statusOf(lees)).toBe("declined");
    expect(await statusOf(anas)).toBe("cancelled");
    const removal = (await events()).filter((e) => e.type === "tool_removed_by_admin");
    // One per affected borrower (with their loan), one for the owner (no loan).
    expect(removal.map((e) => e.loanId ?? "owner").sort()).toEqual([anas, lees, "owner"].sort());
  });
});
