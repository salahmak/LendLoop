/**
 * The notification outbox (KTD6, KTD7): one delivery row per (event,
 * recipient), relayed to n8n by a workpool job enqueued in the same
 * transaction as the state change.
 */
import { Workpool } from "@convex-dev/workpool";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { loadEventSubjects } from "./events";
import type { Channel } from "./payload";

/** Stale re-sends (KTD7) stop after this many attempts; separate from workpool retries. */
export const MAX_DELIVERY_ATTEMPTS = 3;
/** How long a dispatched or claimed delivery may wait for its result. */
export const LEASE_MS = 2 * 60 * 1000;
/** Wait before re-sending after the channel said it is unreachable (rate limit, outage). */
export const UNREACHABLE_RETRY_MS = 30 * 1000;

export const deliveryPool = new Workpool(components.deliveryPool, {
  maxParallelism: 5,
  retryActionsByDefault: true,
  // The first try plus up to 5 retries, 30 s apart and doubling.
  defaultRetryBehavior: { maxAttempts: 6, initialBackoffMs: 30_000, base: 2 },
});

export function getNotificationSettings(ctx: QueryCtx, userId: Id<"users">) {
  return ctx.db
    .query("notificationSettings")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

/** Discord only with a stored webhook; email until the member picks another (R22). */
export function effectiveChannel(settings: Doc<"notificationSettings"> | null): Channel {
  return settings?.channel === "discord" && settings.discordUrl ? "discord" : "email";
}

export async function channelFor(ctx: QueryCtx, userId: Id<"users">): Promise<Channel> {
  return effectiveChannel(await getNotificationSettings(ctx, userId));
}

/** Queues the relay for one attempt of a delivery. */
export async function enqueueDelivery(
  ctx: MutationCtx,
  deliveryId: Id<"deliveries">,
  attempt: number,
  runAfter = 0,
): Promise<void> {
  await deliveryPool.enqueueAction(
    ctx,
    internal.outbox.relay,
    { deliveryId, attempt },
    { onComplete: internal.outbox.relayComplete, context: { deliveryId, attempt }, runAfter },
  );
}

/**
 * Everything needed to message one recipient, read fresh at send time (R20):
 * the event, the recipient and their channel now, the loan and tool, and the
 * other party's first name. Null when the event or recipient is gone.
 */
export async function loadSendContext(ctx: QueryCtx, delivery: Doc<"deliveries">) {
  const [event, recipient, channel] = await Promise.all([
    ctx.db.get(delivery.eventId),
    ctx.db.get(delivery.recipientId),
    channelFor(ctx, delivery.recipientId),
  ]);
  if (!event || !recipient) return null;
  const { loan, tool } = await loadEventSubjects(ctx, event);
  const counterpartId = loan
    ? loan.borrowerId === recipient._id
      ? loan.lenderId
      : loan.borrowerId
    : null;
  const counterpart = counterpartId ? await ctx.db.get(counterpartId) : null;
  return { delivery, event, recipient, channel, loan, tool, counterpart };
}

export type SendContext = NonNullable<Awaited<ReturnType<typeof loadSendContext>>>;
