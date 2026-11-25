import { v, type Infer, type ObjectType } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { memberMutation, memberQuery, publicQuery } from "./lib/access";
import { vCategory } from "./lib/categories";
import { appError } from "./lib/errors";
import { getDefaultNeighborhood, getMembership } from "./lib/neighborhoods";
import type { vLoanStatus } from "./schema";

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

function loansWithStatus(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  status: Infer<typeof vLoanStatus>,
) {
  return ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", status));
}

async function loadOwner(
  ctx: QueryCtx,
  neighborhoodId: Id<"neighborhoods">,
  userId: Id<"users">,
) {
  const [user, membership] = await Promise.all([
    ctx.db.get(userId),
    getMembership(ctx, neighborhoodId, userId),
  ]);
  return { firstName: user?.firstName ?? "", trusted: membership?.trustedLender ?? false };
}

function toolView(t: Doc<"tools">) {
  return {
    _id: t._id,
    name: t.name,
    category: t.category,
    condition: t.condition,
    description: t.description,
  };
}

/**
 * The public landing page list (R1): name and category only, for tools not
 * out on loan right now. Nothing else about members or loans leaves here.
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
        return onLoan ? null : { name: t.name, category: t.category };
      }),
    );
    return rows.filter((r) => r !== null);
  },
});

/** Every tool in the neighborhood with availability and owner trust (R6). */
export const listTools = memberQuery({
  args: { category: v.optional(vCategory), trustedOnly: v.optional(v.boolean()) },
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
        const [approved, pickedUp] = await Promise.all([
          loansWithStatus(ctx, t._id, "approved").collect(),
          loansWithStatus(ctx, t._id, "picked_up").collect(),
        ]);
        return {
          ...toolView(t),
          ownerFirstName: owner.firstName,
          ownerTrusted: owner.trusted,
          isMine: t.ownerId === ctx.user._id,
          status: pickedUp.length > 0 ? ("on_loan" as const) : ("available" as const),
          booked: [...pickedUp, ...approved]
            .map((l) => ({ start: l.start, end: l.end }))
            .sort((a, b) => a.start.localeCompare(b.start)),
        };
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
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.deletedAt !== undefined || tool.neighborhoodId !== ctx.neighborhoodId) {
      throw appError("NOT_FOUND");
    }
    if (tool.ownerId !== ctx.user._id) throw appError("FORBIDDEN");
    await ctx.db.patch(toolId, cleanFields(fields));
  },
});
