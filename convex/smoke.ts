/**
 * Hooks for scripts/e2e-smoke.mts. Internal, so only a holder of the
 * deployment's admin key can call them (`npx convex run`).
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { getDefaultNeighborhood } from "./lib/neighborhoods";

/** Queues a test notification to a member, through the real outbox. */
export const sendTestNotification = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    const neighborhood = await getDefaultNeighborhood(ctx);
    if (!user || !neighborhood) throw new Error(`No member with email ${email}`);
    return await recordEvent(ctx, {
      neighborhoodId: neighborhood._id,
      type: "test_notification",
      actorId: user._id,
      subjectUserId: user._id,
    });
  },
});

/** Where the event's deliveries stand. */
export const deliveryStatus = internalQuery({
  args: { eventId: v.id("events") },
  handler: async (ctx, { eventId }) => {
    const deliveries = await ctx.db
      .query("deliveries")
      .withIndex("by_event", (q) => q.eq("eventId", eventId))
      .collect();
    return deliveries.map((d) => ({
      status: d.status,
      channel: d.channel,
      errorCode: d.errorCode,
    }));
  },
});
