import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Infer } from "convex/values";
import type { vEventType } from "../schema";
import { channelFor, enqueueDelivery } from "./delivery";
import { recipientsFor } from "./recipients";

export type EventType = Infer<typeof vEventType>;

export type NewEvent = {
  neighborhoodId: Id<"neighborhoods">;
  type: EventType;
  actorId?: Id<"users">;
  loanId?: Id<"loans">;
  toolId?: Id<"tools">;
  subjectUserId?: Id<"users">;
};

/** The loan and tool an event is about, as they are now. */
export async function loadEventSubjects(
  ctx: QueryCtx,
  event: { loanId?: Id<"loans">; toolId?: Id<"tools"> },
) {
  const loan = event.loanId ? await ctx.db.get(event.loanId) : null;
  const toolId = event.toolId ?? loan?.toolId;
  const tool = toolId ? await ctx.db.get(toolId) : null;
  return { loan, tool };
}

/**
 * Records an immutable event and its deliveries in the caller's transaction
 * (R17, KTD6): one pending delivery per recipient (KTD12), each with a relay
 * job. If the mutation later throws, all of it rolls back together.
 */
export async function recordEvent(ctx: MutationCtx, event: NewEvent): Promise<Id<"events">> {
  const eventId = await ctx.db.insert("events", event);
  const { loan, tool } = await loadEventSubjects(ctx, event);
  const recipients = recipientsFor({
    type: event.type,
    actorId: event.actorId,
    subjectUserId: event.subjectUserId,
    loan: loan ?? undefined,
    tool: tool ?? undefined,
  });
  for (const recipientId of recipients) {
    const deliveryId = await ctx.db.insert("deliveries", {
      neighborhoodId: event.neighborhoodId,
      eventId,
      recipientId,
      channel: await channelFor(ctx, recipientId),
      status: "pending",
      attempt: 1,
      updatedAt: Date.now(),
    });
    await enqueueDelivery(ctx, deliveryId, 1);
  }
  return eventId;
}
