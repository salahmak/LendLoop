/**
 * Relaying deliveries to n8n and tracking their status (KTD6, KTD7).
 * Status only moves forward: pending → dispatched → sent | failed. Nothing
 * overwrites sent or failed except an admin retry.
 */
import { vOnCompleteValidator } from "@convex-dev/workpool";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { adminMutation } from "./lib/access";
import {
  enqueueDelivery,
  LEASE_MS,
  loadSendContext,
  MAX_DELIVERY_ATTEMPTS,
  UNREACHABLE_RETRY_MS,
} from "./lib/delivery";
import { appError, cleanMessage } from "./lib/errors";
import { buildPayload, type OutboundPayload } from "./lib/payload";
import { n8nTransport } from "./lib/transport";
import { vErrorCode } from "./schema";

const vAttempt = { deliveryId: v.id("deliveries"), attempt: v.number() };

/**
 * Builds the payload from current data (R20). Returns null when this attempt
 * is no longer the one to send. Records the recipient's channel as of now.
 */
export const prepareSend = internalMutation({
  args: vAttempt,
  handler: async (ctx, { deliveryId, attempt }): Promise<OutboundPayload | null> => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.status !== "pending" || delivery.attempt !== attempt) return null;
    const send = await loadSendContext(ctx, delivery);
    if (!send) return null;
    if (send.channel !== delivery.channel)
      await ctx.db.patch(deliveryId, { channel: send.channel });
    return buildPayload(send);
  },
});

/** The workpool job: send one attempt. Throwing makes workpool retry with backoff. */
export const relay = internalAction({
  args: vAttempt,
  handler: async (ctx, args): Promise<void> => {
    const payload = await ctx.runMutation(internal.outbox.prepareSend, args);
    if (!payload) return;
    await n8nTransport().send(payload);
  },
});

/** The job's final outcome, applied only if nothing newer happened (KTD7). */
export const relayComplete = internalMutation({
  args: vOnCompleteValidator(v.object(vAttempt)),
  handler: async (ctx, { context, result }) => {
    const delivery = await ctx.db.get(context.deliveryId);
    if (!delivery || delivery.status !== "pending" || delivery.attempt !== context.attempt) return;
    const now = Date.now();
    if (result.kind === "success") {
      await ctx.db.patch(delivery._id, { status: "dispatched", dispatchedAt: now, updatedAt: now });
    } else if (result.kind === "failed") {
      await ctx.db.patch(delivery._id, {
        status: "failed",
        errorCode: "CHANNEL_UNREACHABLE",
        errorMessage: cleanMessage(result.error),
        completedAt: now,
        updatedAt: now,
      });
    }
  },
});

/**
 * n8n's result for one attempt (KTD9): idempotent, and a result for an older
 * attempt never changes the current status. An unreachable channel is tried
 * again as a new attempt, up to MAX_DELIVERY_ATTEMPTS (ADR 0005).
 */
export const recordResult = internalMutation({
  args: {
    ...vAttempt,
    delivered: v.boolean(),
    errorCode: v.optional(vErrorCode),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<"updated" | "retrying" | "unchanged" | "superseded"> => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery) return "unchanged";
    if (delivery.attempt !== args.attempt) return "superseded";
    if (delivery.status === "sent" || delivery.status === "failed") return "unchanged";
    const unreachable = !args.delivered && args.errorCode === "CHANNEL_UNREACHABLE";
    if (unreachable && delivery.attempt < MAX_DELIVERY_ATTEMPTS) {
      await resend(ctx, delivery, UNREACHABLE_RETRY_MS);
      return "retrying";
    }
    const now = Date.now();
    await ctx.db.patch(delivery._id, {
      status: args.delivered ? "sent" : "failed",
      errorCode: args.delivered ? undefined : (args.errorCode ?? "UNKNOWN"),
      errorMessage: args.delivered ? undefined : cleanMessage(args.message),
      completedAt: now,
      updatedAt: now,
    });
    return "updated";
  },
});

/** n8n accepted the delivery but never claimed it or reported back. */
function isStale(d: Doc<"deliveries">, now: number): boolean {
  const deadline = Math.max((d.dispatchedAt ?? d.updatedAt) + LEASE_MS, d.leaseExpiresAt ?? 0);
  return now > deadline;
}

/** Puts a delivery back in the queue as a fresh attempt. */
async function resend(ctx: MutationCtx, d: Doc<"deliveries">, runAfter = 0) {
  const attempt = d.attempt + 1;
  await ctx.db.patch(d._id, {
    status: "pending",
    attempt,
    dispatchedAt: undefined,
    claimedAttempt: undefined,
    leaseExpiresAt: undefined,
    completedAt: undefined,
    errorCode: undefined,
    errorMessage: undefined,
    updatedAt: Date.now(),
  });
  await enqueueDelivery(ctx, d._id, attempt, runAfter);
}

/**
 * Re-sends stale deliveries, or gives up after the last attempt (KTD7).
 * Also drops expired Discord tickets, used or not.
 */
export const sweepStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("discordTickets")
      .withIndex("by_expires", (q) => q.lt("expiresAt", now))
      .take(500);
    for (const ticket of expired) await ctx.db.delete(ticket._id);

    const dispatched = await ctx.db
      .query("deliveries")
      .withIndex("by_status", (q) => q.eq("status", "dispatched"))
      .collect();
    for (const d of dispatched.filter((d) => isStale(d, now))) {
      if (d.attempt >= MAX_DELIVERY_ATTEMPTS) {
        await ctx.db.patch(d._id, {
          status: "failed",
          errorCode: "TIMEOUT",
          completedAt: now,
          updatedAt: now,
        });
      } else {
        await resend(ctx, d);
      }
    }
  },
});

/** Admin "Retry" on a failed delivery (R34): a fresh attempt through the normal relay. */
export const retryDelivery = adminMutation({
  args: { deliveryId: v.id("deliveries") },
  handler: async (ctx, { deliveryId }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.neighborhoodId !== ctx.neighborhoodId) throw appError("NOT_FOUND");
    if (delivery.status !== "failed") {
      throw appError("CONFLICT", "Only a failed delivery can be retried.");
    }
    await resend(ctx, delivery);
  },
});
