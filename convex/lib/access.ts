/**
 * The only place allowed to import `query`, `mutation` and `action` from
 * `_generated/server` (ESLint enforces this, KTD3). Every public Convex
 * function is built from one of these wrappers, so authorization lives here
 * and never depends on the UI hiding a button (R3).
 */
import { customMutation, customQuery } from "convex-helpers/server/customFunctions";
import type { UserIdentity } from "convex/server";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { action, mutation, query, type QueryCtx } from "../_generated/server";
import { appError } from "./errors";
import { getDefaultNeighborhood, getMembership } from "./neighborhoods";

/** Lower-cased emails from ADMIN_EMAILS (comma-separated). */
export function adminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Admin only when the email is verified and on the allow-list right now (R2). */
export function isAllowListedAdmin(identity: UserIdentity): boolean {
  return (
    identity.emailVerified === true &&
    typeof identity.email === "string" &&
    adminEmails().has(identity.email.toLowerCase())
  );
}

async function requireIdentity(ctx: QueryCtx): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw appError("UNAUTHENTICATED");
  return identity;
}

export type MemberCtx = {
  identity: UserIdentity;
  user: Doc<"users">;
  membership: Doc<"memberships">;
  neighborhoodId: Id<"neighborhoods">;
};

async function resolveMember(ctx: QueryCtx): Promise<MemberCtx> {
  const identity = await requireIdentity(ctx);
  const user = await ctx.db
    .query("users")
    .withIndex("by_subject", (q) => q.eq("subject", identity.subject))
    .unique();
  const neighborhood = await getDefaultNeighborhood(ctx);
  if (!user || !neighborhood) throw appError("NOT_A_MEMBER");
  const membership = await getMembership(ctx, neighborhood._id, user._id);
  if (!membership) throw appError("NOT_A_MEMBER");
  return { identity, user, membership, neighborhoodId: neighborhood._id };
}

/**
 * Stored role AND a live allow-list check, so removing an email from
 * ADMIN_EMAILS takes effect on the next call, before any re-sync (KTD3).
 */
async function resolveAdmin(ctx: QueryCtx): Promise<MemberCtx> {
  const member = await resolveMember(ctx);
  if (member.membership.role !== "admin" || !isAllowListedAdmin(member.identity)) {
    throw appError("FORBIDDEN");
  }
  return member;
}

/** The caller as a member, or null when signed out or not a member. */
export async function currentMember(ctx: QueryCtx): Promise<MemberCtx | null> {
  try {
    return await resolveMember(ctx);
  } catch (error) {
    // Only "signed out" or "not a member" mean no access; anything else is a real failure.
    if (error instanceof ConvexError) return null;
    throw error;
  }
}

/** No identity. Reserved for the public landing page's available-tools list. */
export const publicQuery = query;

/**
 * No identity. Reserved for `photos.signedPhotoUrl`, which signs a link only after
 * an internal query (run with the caller's identity) allows it.
 */
export const publicAction = action;

/** Identity but no membership yet. Reserved for `users.syncMe`. */
export const identityMutation = customMutation(mutation, {
  args: {},
  input: async (ctx) => ({ ctx: { identity: await requireIdentity(ctx) }, args: {} }),
});

export const memberQuery = customQuery(query, {
  args: {},
  input: async (ctx) => ({ ctx: await resolveMember(ctx), args: {} }),
});

export const memberMutation = customMutation(mutation, {
  args: {},
  input: async (ctx) => ({ ctx: await resolveMember(ctx), args: {} }),
});

export const adminQuery = customQuery(query, {
  args: {},
  input: async (ctx) => ({ ctx: await resolveAdmin(ctx), args: {} }),
});

export const adminMutation = customMutation(mutation, {
  args: {},
  input: async (ctx) => ({ ctx: await resolveAdmin(ctx), args: {} }),
});
