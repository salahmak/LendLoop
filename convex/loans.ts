import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { memberMutation, memberQuery, type MemberCtx } from "./lib/access";
import { isCalendarDate, rangesOverlap, today } from "./lib/dates";
import { appError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { isClosed, isOverdue, type LoanAction, type LoanActor } from "./lib/loanRules";
import { assertNoBookedOverlap, bookedLoans, changeLoan, loansWithStatus } from "./lib/loans";
import { getActiveTool } from "./lib/tools";
import { coverThumb } from "./lib/photos";

const NOTE_MAX = 280;
/** Each list view shows at most this many loans, newest first. */
const LIST_LIMIT = 100;

/** Asks to borrow another member's tool for an inclusive date range (R9, R39). */
export const requestLoan = memberMutation({
  args: {
    toolId: v.id("tools"),
    start: v.string(),
    end: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { toolId, start, end, note }) => {
    if (!isCalendarDate(start) || !isCalendarDate(end)) {
      throw appError("INVALID_INPUT", "Dates must be YYYY-MM-DD.");
    }
    if (start < today()) throw appError("INVALID_INPUT", "The start date is in the past.");
    if (end < start) throw appError("INVALID_INPUT", "The end date is before the start date.");
    const cleanNote = note?.trim() || undefined;
    if (cleanNote && cleanNote.length > NOTE_MAX) {
      throw appError("INVALID_INPUT", `The note must be at most ${NOTE_MAX} characters.`);
    }

    const tool = await getActiveTool(ctx, toolId);
    if (tool.ownerId === ctx.user._id) {
      throw appError("INVALID_INPUT", "You can't borrow your own tool.");
    }
    await assertNoBookedOverlap(ctx, toolId, { start, end });

    const loanId = await ctx.db.insert("loans", {
      neighborhoodId: ctx.neighborhoodId,
      toolId,
      lenderId: tool.ownerId,
      borrowerId: ctx.user._id,
      start,
      end,
      status: "requested",
      note: cleanNote,
      updatedAt: Date.now(),
    });
    await recordEvent(ctx, {
      neighborhoodId: ctx.neighborhoodId,
      type: "loan_requested",
      actorId: ctx.user._id,
      loanId,
      toolId,
    });
    return loanId;
  },
});

/** The loan and the caller's side of it; outsiders are rejected (AE4). */
async function loadOwnLoan(
  ctx: MutationCtx & MemberCtx,
  loanId: Id<"loans">,
): Promise<{ loan: Doc<"loans">; actor: LoanActor }> {
  const loan = await ctx.db.get(loanId);
  if (!loan || loan.neighborhoodId !== ctx.neighborhoodId) throw appError("NOT_FOUND");
  if (loan.lenderId === ctx.user._id) return { loan, actor: "lender" };
  if (loan.borrowerId === ctx.user._id) return { loan, actor: "borrower" };
  throw appError("FORBIDDEN");
}

/**
 * Approves a request (R11) and auto-declines the other pending requests for
 * overlapping days (R12), all in one transaction.
 */
export const approve = memberMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const { loan, actor } = await loadOwnLoan(ctx, loanId);
    await changeLoan(ctx, loan, "approve", actor, { actorId: ctx.user._id });
    // Re-checked here, not only at request time: another request may have
    // been approved since. Throwing rolls back the approval above.
    await assertNoBookedOverlap(ctx, loan.toolId, loan, loan._id);

    const pending = await loansWithStatus(ctx, loan.toolId, "requested").collect();
    const clashing = pending.filter((p) => p._id !== loan._id && rangesOverlap(p, loan));
    for (const other of clashing) {
      await changeLoan(ctx, other, "decline", "system", {
        type: "loan_auto_declined",
      });
    }
  },
});

/** decline, cancel, markPickedUp and markReturned differ only in the action. */
function loanAction(action: LoanAction) {
  return memberMutation({
    args: { loanId: v.id("loans") },
    handler: async (ctx, { loanId }) => {
      const { loan, actor } = await loadOwnLoan(ctx, loanId);
      await changeLoan(ctx, loan, action, actor, { actorId: ctx.user._id });
    },
  });
}

export const decline = loanAction("decline");
export const cancel = loanAction("cancel");
export const markPickedUp = loanAction("pick_up");
export const markReturned = loanAction("return");

/**
 * A loan as its lender or borrower sees it. Only call this for one of the two
 * parties: it includes the handover note (R39).
 */
export async function partyLoanView(ctx: QueryCtx, loan: Doc<"loans">, day: string) {
  const [tool, lender, borrower] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.lenderId),
    ctx.db.get(loan.borrowerId),
  ]);
  // Why a loan closed (declined by hand, auto-declined, listing removed...).
  const lastEvent = isClosed(loan.status)
    ? await ctx.db
        .query("events")
        .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
        .order("desc")
        .first()
    : null;
  return {
    _id: loan._id,
    toolId: loan.toolId,
    toolName: tool?.name ?? "",
    toolCategory: tool?.category ?? "hand_tools",
    toolPhotoUrl: tool ? coverThumb(tool) : null,
    lenderFirstName: lender?.firstName ?? "",
    borrowerFirstName: borrower?.firstName ?? "",
    start: loan.start,
    end: loan.end,
    status: loan.status,
    note: loan.note,
    isOverdue: isOverdue(loan, day),
    closedBy: lastEvent?.type,
    updatedAt: loan.updatedAt,
  };
}

/** One loan for its detail page, for the lender or borrower only (R39). */
export const getLoan = memberQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.neighborhoodId !== ctx.neighborhoodId) return null;
    const role =
      loan.lenderId === ctx.user._id
        ? ("lender" as const)
        : loan.borrowerId === ctx.user._id
          ? ("borrower" as const)
          : null;
    if (!role) return null;
    const events = await ctx.db
      .query("events")
      .withIndex("by_loan", (q) => q.eq("loanId", loanId))
      .collect();
    return {
      ...(await partyLoanView(ctx, loan, today())),
      role,
      history: events.map((e) => ({ type: e.type, at: e._creationTime })),
    };
  },
});

async function partyLoanViews(ctx: QueryCtx, loans: Doc<"loans">[]) {
  const day = today();
  return await Promise.all(loans.map((l) => partyLoanView(ctx, l, day)));
}

/** Loans the caller asked for, newest first (R14). */
export const myRequests = memberQuery({
  args: {},
  handler: async (ctx) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", ctx.user._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await partyLoanViews(ctx, loans);
  },
});

/** Every loan of the caller's tools, newest first; the UI groups by status (R14). */
export const incomingRequests = memberQuery({
  args: {},
  handler: async (ctx) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", ctx.user._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await partyLoanViews(ctx, loans);
  },
});

/** The caller's listings, each with its current loan and pending count (R14). */
export const myListingsWithLoans = memberQuery({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", ctx.user._id))
      .collect();
    const day = today();
    const active = tools.filter(
      (t) => t.deletedAt === undefined && t.neighborhoodId === ctx.neighborhoodId,
    );
    const rows = await Promise.all(
      active.map(async (t) => {
        const [pending, booked] = await Promise.all([
          loansWithStatus(ctx, t._id, "requested").collect(),
          bookedLoans(ctx, t._id),
        ]);
        // Booked loans never overlap, so the earliest is the one out now or next.
        const current = booked.sort((a, b) => a.start.localeCompare(b.start))[0];
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          photoUrl: coverThumb(t),
          pendingCount: pending.length,
          currentLoan: current ? await partyLoanView(ctx, current, day) : null,
        };
      }),
    );
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
});
