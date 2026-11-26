/**
 * Idempotent demo seed (KTD18), run by convex-init on every `docker compose up`.
 *
 * Sam (lender), Ana (borrower) and Priya (admin) use Clerk test emails so a
 * reviewer can sign in as them with Clerk's fixed development code; `syncMe`
 * links them only when DEMO_MODE=true. The other neighbors use `.invalid`
 * emails that can never be linked to a real account.
 */
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { adminEmails } from "./lib/access";
import type { Category } from "./lib/categories";
import { addDays, today } from "./lib/dates";
import { getOrCreateDefaultNeighborhood } from "./lib/neighborhoods";

type SeedMember = { key: string; firstName: string; email: string; trusted: boolean };

export const SEED_MEMBERS: SeedMember[] = [
  { key: "sam", firstName: "Sam", email: "sam+clerk_test@example.com", trusted: true },
  { key: "ana", firstName: "Ana", email: "ana+clerk_test@example.com", trusted: false },
  { key: "priya", firstName: "Priya", email: "priya+clerk_test@example.com", trusted: false },
  { key: "lee", firstName: "Lee", email: "lee@seed.lendloop.invalid", trusted: true },
  { key: "maya", firstName: "Maya", email: "maya@seed.lendloop.invalid", trusted: false },
  { key: "omar", firstName: "Omar", email: "omar@seed.lendloop.invalid", trusted: false },
];

type SeedTool = {
  key: string;
  owner: string;
  name: string;
  category: Category;
  condition: string;
  description: string;
};

const SEED_TOOLS: SeedTool[] = [
  {
    key: "drill",
    owner: "sam",
    name: "Cordless drill 18V",
    category: "power_tools",
    condition: "Good",
    description: "Two batteries and a charger. Drill and driver bits in the case.",
  },
  {
    key: "saw",
    owner: "sam",
    name: "Circular saw",
    category: "power_tools",
    condition: "Good",
    description: "7¼ inch blade, fresh. Bring your own safety glasses.",
  },
  {
    key: "mixer",
    owner: "lee",
    name: "Stand mixer",
    category: "kitchen",
    condition: "Like new",
    description: "Whisk, paddle and dough hook. Bowl is dishwasher safe.",
  },
  {
    key: "trimmer",
    owner: "lee",
    name: "Hedge trimmer",
    category: "garden",
    condition: "Fair",
    description: "Corded, 20 m extension lead included.",
  },
  {
    key: "washer",
    owner: "maya",
    name: "Pressure washer",
    category: "cleaning",
    condition: "Good",
    description: "Patio cleaner attachment. Needs an outdoor tap.",
  },
  {
    key: "tent",
    owner: "omar",
    name: "4-person tent",
    category: "camping",
    condition: "Good",
    description: "Pitches in ten minutes. Footprint and pegs in the bag.",
  },
  {
    key: "blower",
    owner: "omar",
    name: "Leaf blower",
    category: "garden",
    condition: "Good",
    description: "Battery powered, about 30 minutes per charge.",
  },
  {
    key: "sockets",
    owner: "priya",
    name: "Socket set",
    category: "hand_tools",
    condition: "Like new",
    description: "Metric and imperial, ¼ and ⅜ inch drive.",
  },
];

export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.DEMO_MODE !== "true") return "demo mode off";
    const neighborhood = await getOrCreateDefaultNeighborhood(ctx);
    if (neighborhood.seededAt !== undefined) return "already seeded";
    const neighborhoodId = neighborhood._id;
    const admins = adminEmails();

    const users = new Map<string, Id<"users">>();
    for (const m of SEED_MEMBERS) {
      const userId = await ctx.db.insert("users", {
        firstName: m.firstName,
        email: m.email,
        isSeed: true,
      });
      users.set(m.key, userId);
      await ctx.db.insert("memberships", {
        neighborhoodId,
        userId,
        role: admins.has(m.email) ? "admin" : "user",
        trustedLender: m.trusted,
      });
    }

    const tools = new Map<string, Id<"tools">>();
    for (const t of SEED_TOOLS) {
      const toolId = await ctx.db.insert("tools", {
        neighborhoodId,
        ownerId: users.get(t.owner)!,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
      });
      tools.set(t.key, toolId);
    }

    const now = Date.now();
    const day = today();
    // Picked up and past its end date: the overdue workflow's first target.
    await ctx.db.insert("loans", {
      neighborhoodId,
      toolId: tools.get("saw")!,
      lenderId: users.get("sam")!,
      borrowerId: users.get("ana")!,
      start: addDays(day, -6),
      end: addDays(day, -2),
      status: "picked_up",
      note: "Can I grab it Saturday morning?",
      updatedAt: now,
    });
    // A request waiting on Sam, so his Incoming tab is not empty.
    await ctx.db.insert("loans", {
      neighborhoodId,
      toolId: tools.get("drill")!,
      lenderId: users.get("sam")!,
      borrowerId: users.get("ana")!,
      start: addDays(day, 3),
      end: addDays(day, 5),
      status: "requested",
      note: "Putting up shelves. Happy to pick up after 6pm.",
      updatedAt: now,
    });

    await ctx.db.patch(neighborhoodId, { seededAt: now });
    return "seeded";
  },
});

/**
 * Gives the demo tools their illustrations, once per deployment: convex-init
 * uploads docker/seed-photos/<key>.jpg and <key>-thumb.jpg under `seed/` just before
 * (scripts/seed-photos.mts). Also covers a deployment seeded before
 * photos existed.
 */
export const linkPhotos = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (process.env.DEMO_MODE !== "true") return "demo mode off";
    const neighborhood = await getOrCreateDefaultNeighborhood(ctx);
    if (neighborhood.seededAt === undefined) return "not seeded";
    if (neighborhood.seedPhotosAt !== undefined) return "already linked";

    const tools = await ctx.db
      .query("tools")
      .withIndex("by_neighborhood", (q) => q.eq("neighborhoodId", neighborhood._id))
      .collect();
    for (const tool of tools) {
      const seed = SEED_TOOLS.find((s) => s.name === tool.name);
      if (!seed || tool.photos?.length || tool.deletedAt !== undefined) continue;
      if (!(await ctx.db.get(tool.ownerId))?.isSeed) continue;
      await ctx.db.patch(tool._id, { photos: [`seed/${seed.key}`] });
    }
    await ctx.db.patch(neighborhood._id, { seedPhotosAt: Date.now() });
    return "linked";
  },
});
