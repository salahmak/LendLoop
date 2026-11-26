import { v, type ObjectType } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  adminMutation,
  memberMutation,
  memberQuery,
  publicQuery,
  type MemberCtx,
} from "./lib/access";
import { vCategory } from "./lib/categories";
import { displayDate } from "./lib/dates";
import { appError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { bookedLoans, changeLoan, loansWithStatus } from "./lib/loans";
import { getActiveTool } from "./lib/tools";
import { getDefaultNeighborhood, getMembership } from "./lib/neighborhoods";
import { coverThumb, dropPhotos, photoViews } from "./lib/photos";

const toolFields = {
  name: v.string(),
  category: vCategory,
  condition: v.string(),
  description: v.string(),
};
type ToolFields = ObjectType<typeof toolFields>;

const LIMITS = { name: 80, condition: 40, description: 500 };

/** Trims a text field and rejects it when empty or too long. */
function cleanText(value: string, field: keyof typeof LIMITS): string {
  const text = value.trim();
  if (text.length === 0) throw appError("INVALID_INPUT", `The ${field} is required.`);
  if (text.length > LIMITS[field]) {
    throw appError("INVALID_INPUT", `The ${field} must be at most ${LIMITS[field]} characters.`);
  }
  return text;
}

function cleanFields(fields: ToolFields): ToolFields {
  return {
    name: cleanText(fields.name, "name"),
    category: fields.category,
    condition: cleanText(fields.condition, "condition"),
    description: cleanText(fields.description, "description"),
  };
}

/** Listings that have not been deleted or removed. */
async function activeTools(ctx: QueryCtx, neighborhoodId: Id<"neighborhoods">) {
  const tools = await ctx.db
    .query("tools")
    .withIndex("by_neighborhood", (q) => q.eq("neighborhoodId", neighborhoodId))
    .collect();
  return tools.filter((t) => t.deletedAt === undefined);
}

async function loadOwner(ctx: QueryCtx, neighborhoodId: Id<"neighborhoods">, userId: Id<"users">) {
  const [user, membership] = await Promise.all([
    ctx.db.get(userId),
    getMembership(ctx, neighborhoodId, userId),
  ]);
  return {
    firstName: user?.firstName ?? "",
    trusted: membership?.trustedLender ?? false,
  };
}

function toolView(t: Doc<"tools">) {
  return {
    _id: t._id,
    name: t.name,
    category: t.category,
    condition: t.condition,
    description: t.description,
    photoUrl: coverThumb(t),
    photos: photoViews(t),
    photoMembersOnly: t.photoMembersOnly ?? false,
  };
}

/**
 * The public landing page list (R1): name and category, plus the cover photo unless
 * its owner opted out (ADR 0007), for tools not out on loan right now.
 * Nothing about members or loans leaves here.
 */
export const publicAvailableTools = publicQuery({
  args: {},
  handler: async (ctx) => {
    const neighborhood = await getDefaultNeighborhood(ctx);
    if (!neighborhood) return [];
    const tools = await activeTools(ctx, neighborhood._id);
    const rows = await Promise.all(
      tools.map(async (t) => {
        const onLoan = await loansWithStatus(ctx, t._id, "picked_up").first();
        if (onLoan) return null;
        return {
          name: t.name,
          category: t.category,
          photoUrl: t.photoMembersOnly ? null : coverThumb(t),
        };
      }),
    );
    return rows.filter((r) => r !== null);
  },
});

/** A tool as members see it: owner, trust, availability and booked days. */
async function memberToolView(
  ctx: QueryCtx & MemberCtx,
  t: Doc<"tools">,
  owner: { firstName: string; trusted: boolean },
) {
  const booked = await bookedLoans(ctx, t._id);
  return {
    ...toolView(t),
    ownerId: t.ownerId,
    ownerFirstName: owner.firstName,
    ownerTrusted: owner.trusted,
    isMine: t.ownerId === ctx.user._id,
    listedAt: t._creationTime,
    status: booked.some((l) => l.status === "picked_up")
      ? ("on_loan" as const)
      : ("available" as const),
    booked: booked
      .map((l) => ({ start: l.start, end: l.end }))
      .sort((a, b) => a.start.localeCompare(b.start)),
  };
}

/** One listing for its detail page, or null when it is gone. */
export const getTool = memberQuery({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.deletedAt !== undefined || tool.neighborhoodId !== ctx.neighborhoodId) {
      return null;
    }
    const owner = await loadOwner(ctx, ctx.neighborhoodId, tool.ownerId);
    return await memberToolView(ctx, tool, owner);
  },
});

/** Every tool in the neighborhood with availability and owner trust (R6). */
export const listTools = memberQuery({
  args: {
    category: v.optional(vCategory),
    trustedOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, { category, trustedOnly }) => {
    const tools = (await activeTools(ctx, ctx.neighborhoodId)).filter(
      (t) => category === undefined || t.category === category,
    );

    const ownerIds = [...new Set(tools.map((t) => t.ownerId))];
    const owners = new Map(
      await Promise.all(
        ownerIds.map(async (id) => [id, await loadOwner(ctx, ctx.neighborhoodId, id)] as const),
      ),
    );

    const rows = await Promise.all(
      tools.map(async (t) => {
        const owner = owners.get(t.ownerId)!;
        return memberToolView(ctx, t, owner);
      }),
    );
    return rows
      .filter((r) => !trustedOnly || r.ownerTrusted)
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** Lists a tool owned by the caller (R5). */
export const createTool = memberMutation({
  args: toolFields,
  handler: async (ctx, args) => {
    return await ctx.db.insert("tools", {
      neighborhoodId: ctx.neighborhoodId,
      ownerId: ctx.user._id,
      ...cleanFields(args),
    });
  },
});

/** Edits a listing; only its owner may (R5). */
export const updateTool = memberMutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...fields }) => {
    const tool = await getActiveTool(ctx, toolId);
    if (tool.ownerId !== ctx.user._id) throw appError("FORBIDDEN");
    await ctx.db.patch(toolId, cleanFields(fields));
  },
});

/**
 * Owner delete (R7): blocked while the tool is booked; otherwise declines its
 * pending requests and hides the listing. Loan history is kept.
 */
export const deleteTool = memberMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const tool = await getActiveTool(ctx, toolId);
    if (tool.ownerId !== ctx.user._id) throw appError("FORBIDDEN");

    const [booked] = await bookedLoans(ctx, toolId);
    if (booked) {
      const borrower = await ctx.db.get(booked.borrowerId);
      throw appError(
        "CONFLICT",
        `${borrower?.firstName ?? "A neighbor"} has this tool booked from ${displayDate(booked.start)} to ${displayDate(booked.end)}. ` +
          "You can delete it once that loan is returned or cancelled.",
      );
    }

    for (const loan of await loansWithStatus(ctx, toolId, "requested").collect()) {
      await changeLoan(ctx, loan, "decline", "lender", {
        actorId: ctx.user._id,
        type: "tool_deleted",
      });
    }
    await ctx.db.patch(toolId, { deletedAt: Date.now() });
    await dropPhotos(ctx, tool);
  },
});

/**
 * Admin removal (R8): hides the listing at once, declines pending requests and
 * cancels approved loans. A picked-up loan carries on until it is returned.
 */
export const adminRemoveTool = adminMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const tool = await getActiveTool(ctx, toolId);
    const event = {
      actorId: ctx.user._id,
      type: "tool_removed_by_admin" as const,
    };
    for (const loan of await loansWithStatus(ctx, toolId, "requested").collect()) {
      await changeLoan(ctx, loan, "decline", "admin", event);
    }
    for (const loan of await loansWithStatus(ctx, toolId, "approved").collect()) {
      await changeLoan(ctx, loan, "cancel", "admin", event);
    }
    await ctx.db.patch(toolId, {
      deletedAt: Date.now(),
      removedByAdminId: ctx.user._id,
    });
    await dropPhotos(ctx, tool);
    // The event without a loan is the owner's notice (KTD12).
    await recordEvent(ctx, {
      neighborhoodId: ctx.neighborhoodId,
      toolId,
      ...event,
    });
  },
});
