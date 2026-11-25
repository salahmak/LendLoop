import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { appError } from "./errors";
import { recordEvent, type EventType } from "./events";
import { displayDate, rangesOverlap, type DateRange } from "./dates";
import { nextStatus, type LoanAction, type LoanActor, type LoanStatus } from "./loanRules";

export function loansWithStatus(ctx: QueryCtx, toolId: Id<"tools">, status: LoanStatus) {
  return ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", status));
}

/** Approved and picked-up loans: the days a tool is already taken. */
export async function bookedLoans(ctx: QueryCtx, toolId: Id<"tools">) {
  const [pickedUp, approved] = await Promise.all([
    loansWithStatus(ctx, toolId, "picked_up").collect(),
    loansWithStatus(ctx, toolId, "approved").collect(),
  ]);
  return [...pickedUp, ...approved];
}

/** Rejects `range` when it overlaps a booked loan of the tool (R9). */
export async function assertNoBookedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  range: DateRange,
  ignoreLoanId?: Id<"loans">,
) {
  const clash = (await bookedLoans(ctx, toolId)).find(
    (l) => l._id !== ignoreLoanId && rangesOverlap(l, range),
  );
  if (clash) {
    throw appError(
      "CONFLICT",
      `Already booked ${displayDate(clash.start)} to ${displayDate(clash.end)}.`,
    );
  }
}

const EVENT_FOR: Record<LoanAction, EventType> = {
  approve: "loan_approved",
  decline: "loan_declined",
  cancel: "loan_cancelled",
  pick_up: "loan_picked_up",
  return: "loan_returned",
};

/**
 * Moves a loan through the transition table and records the event in the
 * same transaction (R17). `eventType` overrides the default event for the
 * action, for example an auto-decline or a listing removal.
 */
export async function changeLoan(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  action: LoanAction,
  actor: LoanActor,
  event: { actorId?: Id<"users">; type?: EventType } = {},
) {
  const status = nextStatus(loan.status, action, actor);
  await ctx.db.patch(loan._id, { status, updatedAt: Date.now() });
  await recordEvent(ctx, {
    neighborhoodId: loan.neighborhoodId,
    type: event.type ?? EVENT_FOR[action],
    actorId: event.actorId,
    loanId: loan._id,
    toolId: loan.toolId,
  });
}
