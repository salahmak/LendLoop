import type { UserIdentity } from "convex/server";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { identityMutation, isAllowListedAdmin, memberQuery } from "./lib/access";
import { recordEvent } from "./lib/events";
import { getOrCreateDefaultNeighborhood } from "./lib/neighborhoods";

/** Shown when Clerk sends no first name (accounts made before names were required). */
export const FALLBACK_FIRST_NAME = "Neighbor";

/**
 * Demo-only linking (KTD18): a signing-in identity takes over a seed member
 * only when demo mode is on, the email is verified, it is a Clerk test email,
 * and that seed member has never been linked.
 */
async function findLinkableSeedMember(
  ctx: MutationCtx,
  identity: UserIdentity,
): Promise<Doc<"users"> | null> {
  const email = identity.email?.toLowerCase();
  if (process.env.DEMO_MODE !== "true") return null;
  if (identity.emailVerified !== true || !email || !email.includes("+clerk_test")) return null;
  const candidates = await ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", email))
    .collect();
  return candidates.find((u) => u.isSeed === true && u.subject === undefined) ?? null;
}

/**
 * Called by the client once Clerk auth is ready (KTD4). Ensures the user row
 * and the default-neighborhood membership, and persists the role from the
 * admin allow-list, recording a role event when it changes.
 */
export const syncMe = identityMutation({
  args: {},
  handler: async (ctx) => {
    const { identity } = ctx;
    const email = identity.email?.toLowerCase() ?? "";
    const givenName = identity.givenName?.trim();

    let user = await ctx.db
      .query("users")
      .withIndex("by_subject", (q) => q.eq("subject", identity.subject))
      .unique();

    if (!user) {
      const seedMember = await findLinkableSeedMember(ctx, identity);
      if (seedMember) {
        await ctx.db.patch(seedMember._id, {
          subject: identity.subject,
          ...(givenName ? { firstName: givenName } : {}),
        });
        user = (await ctx.db.get(seedMember._id))!;
      } else {
        const id = await ctx.db.insert("users", {
          subject: identity.subject,
          firstName: givenName || FALLBACK_FIRST_NAME,
          email,
        });
        user = (await ctx.db.get(id))!;
      }
    } else {
      const updates: Partial<Doc<"users">> = {};
      if (givenName && givenName !== user.firstName) updates.firstName = givenName;
      if (email && email !== user.email) updates.email = email;
      if (Object.keys(updates).length > 0) {
        await ctx.db.patch(user._id, updates);
        user = { ...user, ...updates };
      }
    }

    const neighborhood = await getOrCreateDefaultNeighborhood(ctx);
    const role = isAllowListedAdmin(identity) ? "admin" : "user";
    const userId = user._id;
    let membership = await ctx.db
      .query("memberships")
      .withIndex("by_neighborhood_user", (q) =>
        q.eq("neighborhoodId", neighborhood._id).eq("userId", userId),
      )
      .unique();

    if (!membership) {
      const id = await ctx.db.insert("memberships", {
        neighborhoodId: neighborhood._id,
        userId,
        role,
        trustedLender: false,
      });
      membership = (await ctx.db.get(id))!;
      if (role === "admin") {
        await recordEvent(ctx, {
          neighborhoodId: neighborhood._id,
          type: "role_granted",
          subjectUserId: userId,
        });
      }
    } else if (membership.role !== role) {
      await ctx.db.patch(membership._id, { role });
      membership = { ...membership, role };
      await recordEvent(ctx, {
        neighborhoodId: neighborhood._id,
        type: role === "admin" ? "role_granted" : "role_revoked",
        subjectUserId: userId,
      });
    }

    return {
      userId,
      firstName: user.firstName,
      role: membership.role,
      trustedLender: membership.trustedLender,
    };
  },
});

/** The signed-in member's own profile. */
export const me = memberQuery({
  args: {},
  handler: async (ctx) => ({
    userId: ctx.user._id,
    firstName: ctx.user.firstName,
    email: ctx.user.email,
    role: ctx.membership.role,
    trustedLender: ctx.membership.trustedLender,
  }),
});
