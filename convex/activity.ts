/**
 * A loan's activity feed (R33): what happened and which messages went out,
 * newest first, in words relative to the viewer. The lender, the borrower
 * and admins can see it; only admins see error codes.
 */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { isAllowListedAdmin, memberQuery } from "./lib/access";
import { displayDate } from "./lib/dates";
import { CHANNEL_NAME, type DeliveryErrorCode } from "./lib/payload";

export type ActivityItem = {
  key: string;
  kind: "event" | "message";
  text: string;
  at: number;
  tone: "ok" | "bad" | "neutral";
  code?: DeliveryErrorCode;
};

/** One line per loan event; null for events shown only through their message. */
function eventText(type: Doc<"events">["type"], actor: string, loan: Doc<"loans">) {
  switch (type) {
    case "loan_requested":
      return `${actor} asked for ${displayDate(loan.start)} to ${displayDate(loan.end)}`;
    case "loan_approved":
      return `${actor} approved the request`;
    case "loan_declined":
      return `${actor} declined the request`;
    case "loan_auto_declined":
      return "Declined automatically: someone else was approved for these dates";
    case "loan_cancelled":
      return `${actor} cancelled`;
    case "loan_picked_up":
      return `${actor} marked it picked up`;
    case "loan_returned":
      return `${actor} marked it returned`;
    case "tool_deleted":
      return `${actor} deleted the listing`;
    case "tool_removed_by_admin":
      return `${actor} removed the listing as admin`;
    default:
      return null;
  }
}

function toneOf(status: Doc<"deliveries">["status"]): ActivityItem["tone"] {
  if (status === "sent") return "ok";
  if (status === "failed") return "bad";
  return "neutral";
}

function messageText(type: Doc<"events">["type"], d: Doc<"deliveries">, recipient: string) {
  const by = `by ${CHANNEL_NAME[d.channel]}`;
  const to = recipient === "You" ? "you" : recipient;
  if (d.status === "failed") return `Couldn't notify ${to} ${by}`;
  if (d.status !== "sent") return `Notifying ${to} ${by}…`;
  if (type === "overdue_reminder") return `Overdue reminder sent to ${to} ${by}`;
  return recipient === "You" ? `You were notified ${by}` : `${recipient} was notified ${by}`;
}

export const loanActivity = memberQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }): Promise<ActivityItem[] | null> => {
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.neighborhoodId !== ctx.neighborhoodId) return null;
    // Same live check as adminQuery: someone removed from ADMIN_EMAILS loses it at once.
    const isAdmin = ctx.membership.role === "admin" && isAllowListedAdmin(ctx.identity);
    const isParty = loan.lenderId === ctx.user._id || loan.borrowerId === ctx.user._id;
    if (!isParty && !isAdmin) return null;

    const names = new Map<Id<"users">, string>();
    const nameOf = async (id: Id<"users"> | undefined) => {
      if (!id) return "LendLoop";
      if (id === ctx.user._id) return "You";
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.firstName ?? "Someone");
      return names.get(id)!;
    };

    const events = await ctx.db
      .query("events")
      .withIndex("by_loan", (q) => q.eq("loanId", loanId))
      .collect();
    const items: ActivityItem[] = [];
    for (const event of events) {
      const text = eventText(event.type, await nameOf(event.actorId), loan);
      if (text) {
        // _creationTime has sub-millisecond precision; message times are whole ms.
        items.push({
          key: event._id,
          kind: "event",
          text,
          at: Math.floor(event._creationTime),
          tone: "neutral",
        });
      }
      const deliveries = await ctx.db
        .query("deliveries")
        .withIndex("by_event", (q) => q.eq("eventId", event._id))
        .collect();
      for (const d of deliveries) {
        items.push({
          key: d._id,
          kind: "message",
          text: messageText(event.type, d, await nameOf(d.recipientId)),
          at: d.updatedAt,
          tone: toneOf(d.status),
          ...(isAdmin && d.errorCode ? { code: d.errorCode } : {}),
        });
      }
    }
    // A message follows its event, so on a tie it goes first.
    return items.sort((a, b) => b.at - a.at || (a.kind === "message" ? -1 : 1));
  },
});
