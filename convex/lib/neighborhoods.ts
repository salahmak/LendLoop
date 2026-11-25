import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/** The one neighborhood this version runs (R4). See ADR on multiple neighborhoods. */
export const DEFAULT_NEIGHBORHOOD = { name: "Maple Street", slug: "maple-street" };

export async function getDefaultNeighborhood(
  ctx: QueryCtx,
): Promise<Doc<"neighborhoods"> | null> {
  return await ctx.db
    .query("neighborhoods")
    .withIndex("by_default", (q) => q.eq("isDefault", true))
    .first();
}

export async function getOrCreateDefaultNeighborhood(
  ctx: MutationCtx,
): Promise<Doc<"neighborhoods">> {
  const existing = await getDefaultNeighborhood(ctx);
  if (existing) return existing;
  const id = await ctx.db.insert("neighborhoods", { ...DEFAULT_NEIGHBORHOOD, isDefault: true });
  return (await ctx.db.get(id))!;
}
