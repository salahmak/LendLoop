/**
 * Redeeming a single-use Discord ticket (KTD10, AE10). n8n gets the webhook
 * URL only by presenting a ticket from a granted claim, once, within 2
 * minutes, for the delivery's current attempt.
 */
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { getNotificationSettings } from "./lib/delivery";

/** Marks the ticket used and returns the sealed URL, or null for any refusal. */
export const redeem = internalMutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }) => {
    const ticket = await ctx.db
      .query("discordTickets")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    if (!ticket || ticket.usedAt !== undefined || ticket.expiresAt < Date.now()) return null;
    await ctx.db.patch(ticket._id, { usedAt: Date.now() });

    const delivery = await ctx.db.get(ticket.deliveryId);
    if (!delivery || delivery.attempt !== ticket.attempt) return null;
    const settings = await getNotificationSettings(ctx, delivery.recipientId);
    if (!settings?.discordUrl) return null;
    return { envelope: settings.discordUrl, ownerId: delivery.recipientId };
  },
});
