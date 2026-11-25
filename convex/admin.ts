import { v } from "convex/values";
import { adminMutation, adminQuery } from "./lib/access";
import { appError } from "./lib/errors";
import { recordEvent } from "./lib/events";

/** Every member of the admin's neighborhood, for the members page. */
export const listMembers = adminQuery({
  args: {},
  handler: async (ctx) => {
    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_neighborhood_user", (q) => q.eq("neighborhoodId", ctx.neighborhoodId))
      .collect();
    const rows = await Promise.all(
      memberships.map(async (m) => {
        const user = await ctx.db.get(m.userId);
        return user
          ? {
              userId: user._id,
              firstName: user.firstName,
              email: user.email,
              role: m.role,
              trustedLender: m.trustedLender,
            }
          : null;
      }),
    );
    return rows
      .filter((r) => r !== null)
      .sort((a, b) => a.firstName.localeCompare(b.firstName));
  },
});

/** Marks or unmarks a member as Trusted Lender (R16), with an audit event. */
export const setTrustedLender = adminMutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    const membership = await ctx.db
      .query("memberships")
      .withIndex("by_neighborhood_user", (q) =>
        q.eq("neighborhoodId", ctx.neighborhoodId).eq("userId", userId),
      )
      .unique();
    if (!membership) throw appError("NOT_FOUND");
    if (membership.trustedLender === trusted) return;
    await ctx.db.patch(membership._id, { trustedLender: trusted });
    await recordEvent(ctx, {
      neighborhoodId: ctx.neighborhoodId,
      type: trusted ? "trusted_lender_set" : "trusted_lender_unset",
      actorId: ctx.user._id,
      subjectUserId: userId,
    });
  },
});
