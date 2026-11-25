/**
 * The notification outbox (KTD6, KTD7): one delivery row per (event,
 * recipient), relayed to n8n by a workpool job enqueued in the same
 * transaction as the state change.
 */
import { Workpool } from "@convex-dev/workpool";
import { components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Channel } from "./payload";

/** Stale re-sends (KTD7) stop after this many attempts; separate from workpool retries. */
export const MAX_DELIVERY_ATTEMPTS = 3;
/** How long a dispatched or claimed delivery may wait for its result. */
export const LEASE_MS = 2 * 60 * 1000;

export const deliveryPool = new Workpool(components.deliveryPool, {
  maxParallelism: 5,
  retryActionsByDefault: true,
  // The first try plus up to 5 retries, 30 s apart and doubling.
  defaultRetryBehavior: { maxAttempts: 6, initialBackoffMs: 30_000, base: 2 },
});

/** The member's chosen channel; email until they pick another (R22). */
export async function channelFor(ctx: QueryCtx, userId: Id<"users">): Promise<Channel> {
  const settings = await ctx.db
    .query("notificationSettings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return settings?.channel ?? "email";
}

/** Queues the relay for one attempt of a delivery. */
export async function enqueueDelivery(
  ctx: MutationCtx,
  deliveryId: Id<"deliveries">,
  attempt: number,
): Promise<void> {
  await deliveryPool.enqueueAction(
    ctx,
    internal.outbox.relay,
    { deliveryId, attempt },
    { onComplete: internal.outbox.relayComplete, context: { deliveryId, attempt } },
  );
}
