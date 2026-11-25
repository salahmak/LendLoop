import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { adminMutation, adminQuery } from "./lib/access";
import { today } from "./lib/dates";
import { appError } from "./lib/errors";
import { loadEventSubjects, recordEvent, type EventType } from "./lib/events";
import { getMembership } from "./lib/neighborhoods";
import { partyLoanView } from "./loans";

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
        if (!user) return null;
        const tools = await ctx.db
          .query("tools")
          .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
          .collect();
        return {
          userId: user._id,
          firstName: user.firstName,
          email: user.email,
          role: m.role,
          trustedLender: m.trustedLender,
          toolCount: tools.filter((t) => t.deletedAt === undefined).length,
        };
      }),
    );
    return rows.filter((r) => r !== null).sort((a, b) => a.firstName.localeCompare(b.firstName));
  },
});

/** Marks or unmarks a member as Trusted Lender (R16), with an audit event. */
export const setTrustedLender = adminMutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    const membership = await getMembership(ctx, ctx.neighborhoodId, userId);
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

/** Every loan in the neighborhood, newest first, 50 at a time (R14). No handover notes. */
export const allLoans = adminQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db
      .query("loans")
      .withIndex("by_neighborhood", (q) => q.eq("neighborhoodId", ctx.neighborhoodId))
      .order("desc")
      .paginate(paginationOpts);
    const day = today();
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (loan) => {
          const { note, ...view } = await partyLoanView(ctx, loan, day);
          return view;
        }),
      ),
    };
  },
});

/** Deliveries that failed after every automatic retry, newest first (R34). */
export const failedDeliveries = adminQuery({
  args: {},
  handler: async (ctx) => {
    const failed = await ctx.db
      .query("deliveries")
      .withIndex("by_neighborhood_status", (q) =>
        q.eq("neighborhoodId", ctx.neighborhoodId).eq("status", "failed"),
      )
      .order("desc")
      .take(100);
    return Promise.all(
      failed.map(async (d) => {
        const [event, recipient] = await Promise.all([
          ctx.db.get(d.eventId),
          ctx.db.get(d.recipientId),
        ]);
        const { tool } = event ? await loadEventSubjects(ctx, event) : { tool: null };
        return {
          _id: d._id,
          type: event?.type,
          toolName: tool?.name,
          recipientFirstName: recipient?.firstName ?? "Someone",
          channel: d.channel,
          errorCode: d.errorCode,
          attempt: d.attempt,
          failedAt: d.completedAt ?? d.updatedAt,
        };
      }),
    );
  },
});

/** n8n executions the error workflow reported (R28), newest first. */
export const workflowFailures = adminQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("workflowFailures").order("desc").take(20);
    return rows.map((f) => ({
      _id: f._id,
      workflowName: f.workflowName,
      executionId: f.executionId,
      code: f.code,
      message: f.message,
      at: f._creationTime,
    }));
  },
});

const AUDIT_TYPES: EventType[] = [
  "role_granted",
  "role_revoked",
  "trusted_lender_set",
  "trusted_lender_unset",
  "tool_removed_by_admin",
];

async function firstName(ctx: QueryCtx, id: Id<"users"> | undefined) {
  return (id && (await ctx.db.get(id))?.firstName) || "Someone";
}

async function auditText(ctx: QueryCtx, e: Doc<"events">) {
  const [actor, subject] = await Promise.all([
    firstName(ctx, e.actorId),
    firstName(ctx, e.subjectUserId),
  ]);
  switch (e.type) {
    case "role_granted":
      return { text: `${subject} became an admin`, detail: "From the admin list at sign-in" };
    case "role_revoked":
      return { text: `${subject} is no longer an admin`, detail: "Removed from the admin list" };
    case "trusted_lender_set":
      return { text: `${actor} marked ${subject} as a trusted lender` };
    case "trusted_lender_unset":
      return { text: `${actor} removed trusted lender from ${subject}` };
    default: {
      const { tool } = await loadEventSubjects(ctx, e);
      const owner = await firstName(ctx, tool?.ownerId);
      return { text: `${actor} removed ${tool?.name ?? "a tool"}, listed by ${owner}` };
    }
  }
}

/** Admin-relevant changes, newest first, 50 at a time (R35). */
export const auditLog = adminQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db
      .query("events")
      // A removal writes one event per affected loan; the log shows the one without a loan.
      .withIndex("by_neighborhood_loan", (q) =>
        q.eq("neighborhoodId", ctx.neighborhoodId).eq("loanId", undefined),
      )
      .order("desc")
      .filter((q) => q.or(...AUDIT_TYPES.map((type) => q.eq(q.field("type"), type))))
      .paginate(paginationOpts);
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (e) => ({
          _id: e._id,
          type: e.type,
          at: e._creationTime,
          ...(await auditText(ctx, e)),
        })),
      ),
    };
  },
});
