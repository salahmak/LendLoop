/**
 * Notification settings (R22, R23): the channel, the Discord webhook stored
 * encrypted and never returned, and a test notification to check it works.
 */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { memberMutation, memberQuery } from "./lib/access";
import { effectiveChannel, getNotificationSettings } from "./lib/delivery";
import { discordUrlProblem, isDiscordWebhookUrl } from "./lib/discordUrl";
import { seal } from "./lib/envelope";
import { appError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { vChannel } from "./schema";

/** What the settings page may see: never the URL itself. */
export const getSettings = memberQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await getNotificationSettings(ctx, ctx.user._id);
    return {
      channel: effectiveChannel(settings),
      discordConfigured: settings?.discordUrl !== undefined,
      email: ctx.user.email,
    };
  },
});

type SettingsFields = Partial<Pick<Doc<"notificationSettings">, "channel" | "discordUrl">>;

/** Creates the member's settings row on first change. */
async function saveSettings(
  ctx: MutationCtx,
  userId: Id<"users">,
  existing: Doc<"notificationSettings"> | null,
  fields: SettingsFields,
) {
  if (existing) await ctx.db.patch(existing._id, { ...fields, updatedAt: Date.now() });
  else {
    await ctx.db.insert("notificationSettings", {
      userId,
      channel: "email",
      ...fields,
      updatedAt: Date.now(),
    });
  }
}

/** Saving a webhook also switches the member to Discord. */
export const saveDiscordUrl = memberMutation({
  args: { url: v.string() },
  handler: async (ctx, { url }) => {
    if (!isDiscordWebhookUrl(url)) throw appError("INVALID_INPUT", discordUrlProblem(url));
    const existing = await getNotificationSettings(ctx, ctx.user._id);
    await saveSettings(ctx, ctx.user._id, existing, {
      channel: "discord",
      discordUrl: await seal(url.trim(), ctx.user._id),
    });
  },
});

/** Removing the webhook falls back to email, so nothing is missed. */
export const clearDiscordUrl = memberMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await getNotificationSettings(ctx, ctx.user._id);
    if (existing) {
      await saveSettings(ctx, ctx.user._id, existing, { channel: "email", discordUrl: undefined });
    }
  },
});

export const setChannel = memberMutation({
  args: { channel: vChannel },
  handler: async (ctx, { channel }) => {
    const existing = await getNotificationSettings(ctx, ctx.user._id);
    if (channel === "discord" && !existing?.discordUrl) {
      throw appError("CONFLICT", "Add a Discord webhook first.");
    }
    await saveSettings(ctx, ctx.user._id, existing, { channel });
  },
});

/** Still on its way: no outcome yet. */
const isInFlight = (d: Doc<"deliveries">) => d.status === "pending" || d.status === "dispatched";

async function latestTestDelivery(ctx: QueryCtx, userId: Id<"users">) {
  const event = await ctx.db
    .query("events")
    .withIndex("by_subject_type", (q) =>
      q.eq("subjectUserId", userId).eq("type", "test_notification"),
    )
    .order("desc")
    .first();
  if (!event) return null;
  return ctx.db
    .query("deliveries")
    .withIndex("by_event", (q) => q.eq("eventId", event._id))
    .first();
}

/** The member's latest test notification and how its delivery went. */
export const latestTest = memberQuery({
  args: {},
  handler: async (ctx) => {
    const delivery = await latestTestDelivery(ctx, ctx.user._id);
    if (!delivery) return null;
    return {
      status: delivery.status,
      channel: delivery.channel,
      errorCode: delivery.errorCode,
      updatedAt: delivery.updatedAt,
      inFlight: isInFlight(delivery),
    };
  },
});

/** One at a time: a new test waits until the last one has an outcome. */
export const sendTestNotification = memberMutation({
  args: {},
  handler: async (ctx) => {
    const last = await latestTestDelivery(ctx, ctx.user._id);
    if (last && isInFlight(last)) {
      throw appError("CONFLICT", "The last test is still on its way.");
    }
    await recordEvent(ctx, {
      neighborhoodId: ctx.neighborhoodId,
      type: "test_notification",
      actorId: ctx.user._id,
      subjectUserId: ctx.user._id,
    });
  },
});
