/**
 * Internal functions behind the signed /n8n/* endpoints (http.ts). Convex is
 * the dedupe authority (KTD9): each (delivery, attempt) is granted at most
 * once, and each (loan, day) gets at most one reminder.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { channelFor, LEASE_MS, loadSendContext, type SendContext } from "./lib/delivery";
import { cleanMessage } from "./lib/errors";
import { isOverdue } from "./lib/loanRules";
import { buildAdapterInput, type AdapterInput } from "./lib/payload";
import { TICKET_TTL_MS, ticketHash } from "./lib/tickets";
import { vErrorCode } from "./schema";

export type ClaimResult =
  | { granted: true; input: AdapterInput }
  | {
      granted: false;
      reason:
        | "not_found"
        | "stale_attempt"
        | "already_claimed"
        | "finished"
        | "not_overdue"
        | "wrong_date";
    };

const refused = (reason: Extract<ClaimResult, { granted: false }>["reason"]): ClaimResult => ({
  granted: false,
  reason,
});

/**
 * A granted claim's adapter input. Email gets the address; Discord gets the
 * single-use ticket (minted by the HTTP action), never the URL (KTD10).
 */
async function grant(ctx: MutationCtx, send: SendContext, ticket: string): Promise<ClaimResult> {
  if (send.channel === "email") {
    return { granted: true, input: buildAdapterInput(send, { email: send.recipient.email }) };
  }
  await ctx.db.insert("discordTickets", {
    hash: await ticketHash(ticket),
    deliveryId: send.delivery._id,
    attempt: send.delivery.attempt,
    expiresAt: Date.now() + TICKET_TTL_MS,
  });
  return { granted: true, input: buildAdapterInput(send, { ticket }) };
}

/**
 * Grants the dispatcher one claim per (delivery, attempt), with a 2-minute
 * lease. An expired lease never re-grants the same attempt; recovery is a
 * new attempt from the stale sweep (KTD7). The claim can arrive before the
 * relay's onComplete, so a pending delivery may be claimed too.
 */
export const claimDelivery = internalMutation({
  args: { deliveryId: v.id("deliveries"), attempt: v.number(), ticket: v.string() },
  handler: async (ctx, { deliveryId, attempt, ticket }): Promise<ClaimResult> => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery) return refused("not_found");
    if (delivery.attempt !== attempt) return refused("stale_attempt");
    if (delivery.claimedAttempt === attempt) return refused("already_claimed");
    if (delivery.status !== "pending" && delivery.status !== "dispatched") {
      return refused("finished");
    }
    const send = await loadSendContext(ctx, delivery);
    if (!send) return refused("not_found");

    const now = Date.now();
    await ctx.db.patch(deliveryId, {
      status: "dispatched",
      dispatchedAt: delivery.dispatchedAt ?? now,
      claimedAttempt: attempt,
      leaseExpiresAt: now + LEASE_MS,
      channel: send.channel,
      updatedAt: now,
    });
    return grant(ctx, send, ticket);
  },
});

/** Picked-up loans past their end date on `today` (R13), for the daily workflow. */
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const neighborhoods = await ctx.db.query("neighborhoods").collect();
    const loans = (
      await Promise.all(
        neighborhoods.map((n) =>
          ctx.db
            .query("loans")
            .withIndex("by_neighborhood_status", (q) =>
              q.eq("neighborhoodId", n._id).eq("status", "picked_up"),
            )
            .collect(),
        ),
      )
    ).flat();
    return loans.filter((l) => isOverdue(l, today)).map((l) => ({ loanId: l._id, date: today }));
  },
});

/**
 * One reminder per loan per day (R27, AE6). In one transaction: the reminder
 * row, the event, and a delivery already dispatched and claimed at attempt 1,
 * so the workflow sends it directly. A failed reminder is retried through
 * the normal relay.
 */
export const claimReminder = internalMutation({
  args: { loanId: v.id("loans"), date: v.string(), today: v.string(), ticket: v.string() },
  handler: async (ctx, { loanId, date, today, ticket }): Promise<ClaimResult> => {
    if (date !== today) return refused("wrong_date");
    const loan = await ctx.db.get(loanId);
    if (!loan || !isOverdue(loan, today)) return refused("not_overdue");
    const existing = await ctx.db
      .query("reminders")
      .withIndex("by_loan_date", (q) => q.eq("loanId", loanId).eq("date", date))
      .unique();
    if (existing) return refused("already_claimed");
    const channel = await channelFor(ctx, loan.borrowerId);

    const now = Date.now();
    const eventId = await ctx.db.insert("events", {
      neighborhoodId: loan.neighborhoodId,
      type: "overdue_reminder",
      loanId,
      toolId: loan.toolId,
    });
    const deliveryId = await ctx.db.insert("deliveries", {
      neighborhoodId: loan.neighborhoodId,
      eventId,
      recipientId: loan.borrowerId,
      channel,
      status: "dispatched",
      attempt: 1,
      dispatchedAt: now,
      claimedAttempt: 1,
      leaseExpiresAt: now + LEASE_MS,
      updatedAt: now,
    });
    await ctx.db.insert("reminders", { loanId, date, deliveryId });

    const delivery = await ctx.db.get(deliveryId);
    const send = delivery && (await loadSendContext(ctx, delivery));
    if (!send) throw new Error("A delivery inserted in this transaction is missing");
    return grant(ctx, send, ticket);
  },
});

/** The n8n error workflow's report (KTD11), stored once per execution. */
export const recordFailure = internalMutation({
  args: {
    workflowName: v.string(),
    executionId: v.string(),
    code: vErrorCode,
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("workflowFailures")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .unique();
    if (existing) return { stored: false };
    await ctx.db.insert("workflowFailures", {
      workflowName: args.workflowName.slice(0, 100),
      executionId: args.executionId.slice(0, 100),
      code: args.code,
      message: cleanMessage(args.message),
    });
    return { stored: true };
  },
});
