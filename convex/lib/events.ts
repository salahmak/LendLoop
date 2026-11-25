import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Infer } from "convex/values";
import type { vEventType } from "../schema";

export type EventType = Infer<typeof vEventType>;

export type NewEvent = {
  neighborhoodId: Id<"neighborhoods">;
  type: EventType;
  actorId?: Id<"users">;
  loanId?: Id<"loans">;
  toolId?: Id<"tools">;
  subjectUserId?: Id<"users">;
};

/**
 * Records an immutable event in the caller's transaction (R17). U6 extends this
 * to insert deliveries per the recipient rules and enqueue the relay.
 */
export async function recordEvent(ctx: MutationCtx, event: NewEvent): Promise<Id<"events">> {
  return await ctx.db.insert("events", event);
}
