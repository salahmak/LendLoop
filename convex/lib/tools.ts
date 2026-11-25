import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MemberCtx } from "./access";
import { appError } from "./errors";

/** A listing in the caller's neighborhood that has not been deleted or removed. */
export async function getActiveTool(ctx: QueryCtx & MemberCtx, toolId: Id<"tools">) {
  const tool = await ctx.db.get(toolId);
  if (!tool || tool.deletedAt !== undefined || tool.neighborhoodId !== ctx.neighborhoodId) {
    throw appError("NOT_FOUND");
  }
  return tool;
}
