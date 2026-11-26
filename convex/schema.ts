import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { vCategory } from "./lib/categories";

export const vRole = v.union(v.literal("admin"), v.literal("user"));

export const vLoanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("picked_up"),
  v.literal("returned"),
);

export const vChannel = v.union(v.literal("email"), v.literal("discord"));

export const vEventType = v.union(
  // Loan lifecycle (R17)
  v.literal("loan_requested"),
  v.literal("loan_approved"),
  v.literal("loan_declined"),
  v.literal("loan_auto_declined"),
  v.literal("loan_cancelled"),
  v.literal("loan_picked_up"),
  v.literal("loan_returned"),
  v.literal("overdue_reminder"),
  // Listings
  v.literal("tool_deleted"),
  v.literal("tool_removed_by_admin"),
  // Audit only
  v.literal("trusted_lender_set"),
  v.literal("trusted_lender_unset"),
  v.literal("role_granted"),
  v.literal("role_revoked"),
  // Self-service
  v.literal("test_notification"),
);

export const vDeliveryStatus = v.union(
  v.literal("pending"),
  v.literal("dispatched"),
  v.literal("sent"),
  v.literal("failed"),
);

export const vErrorCode = v.union(
  v.literal("CHANNEL_REJECTED"),
  v.literal("CHANNEL_UNREACHABLE"),
  v.literal("INVALID_DESTINATION"),
  v.literal("TIMEOUT"),
  v.literal("WORKFLOW_FAILED"),
  v.literal("UNKNOWN"),
);

/** AES-GCM envelope for the Discord webhook URL (KTD10). */
export const vEnvelope = v.object({ v: v.number(), iv: v.string(), ct: v.string() });

export default defineSchema({
  neighborhoods: defineTable({
    name: v.string(),
    slug: v.string(),
    isDefault: v.boolean(),
    /** Set once the demo seed has run, so the seed is idempotent. */
    seededAt: v.optional(v.number()),
    /** Set once the demo tools got their illustrations, so a removed one stays removed. */
    seedPhotosAt: v.optional(v.number()),
  })
    .index("by_slug", ["slug"])
    .index("by_default", ["isDefault"]),

  users: defineTable({
    /** Clerk user ID. Absent only for seed members not yet linked (KTD18). */
    subject: v.optional(v.string()),
    firstName: v.string(),
    email: v.string(),
    /** True for rows created by the demo seed. */
    isSeed: v.optional(v.boolean()),
  })
    .index("by_subject", ["subject"])
    .index("by_email", ["email"]),

  /** Role and Trusted Lender live here, per neighborhood (R15). */
  memberships: defineTable({
    neighborhoodId: v.id("neighborhoods"),
    userId: v.id("users"),
    role: vRole,
    trustedLender: v.boolean(),
  })
    .index("by_neighborhood_user", ["neighborhoodId", "userId"])
    .index("by_user", ["userId"]),

  tools: defineTable({
    neighborhoodId: v.id("neighborhoods"),
    ownerId: v.id("users"),
    name: v.string(),
    category: vCategory,
    condition: v.string(),
    description: v.string(),
    /** Soft delete: hidden from lists, loan history kept (R7). */
    deletedAt: v.optional(v.number()),
    removedByAdminId: v.optional(v.id("users")),
    /**
     * Photo ids in the order they were added (ADR 0007). Each id is an
     * object key without extension; see convex/lib/photos.ts.
     */
    photos: v.optional(v.array(v.string())),
    /** The photo lists and the public page show; the first photo when unset. */
    coverPhoto: v.optional(v.string()),
    /** Id handed out for an upload in progress; only this id can be added. */
    pendingPhoto: v.optional(v.string()),
    /** Opt-out: the cover photo shows on the public page unless the owner hides it. */
    photoMembersOnly: v.optional(v.boolean()),
  })
    .index("by_neighborhood", ["neighborhoodId"])
    .index("by_owner", ["ownerId"]),

  loans: defineTable({
    neighborhoodId: v.id("neighborhoods"),
    toolId: v.id("tools"),
    lenderId: v.id("users"),
    borrowerId: v.id("users"),
    /** Inclusive calendar range, YYYY-MM-DD (KTD5). */
    start: v.string(),
    end: v.string(),
    status: vLoanStatus,
    /** Handover note, visible to lender and borrower only (R39). */
    note: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_neighborhood", ["neighborhoodId"])
    .index("by_neighborhood_status", ["neighborhoodId", "status"]),

  /** Immutable facts; IDs only, payloads are built at send time (KTD6). */
  events: defineTable({
    neighborhoodId: v.id("neighborhoods"),
    type: vEventType,
    /** Absent for system actions such as auto-decline by the scheduler. */
    actorId: v.optional(v.id("users")),
    loanId: v.optional(v.id("loans")),
    toolId: v.optional(v.id("tools")),
    subjectUserId: v.optional(v.id("users")),
  })
    .index("by_neighborhood", ["neighborhoodId"])
    .index("by_loan", ["loanId"])
    .index("by_neighborhood_loan", ["neighborhoodId", "loanId"])
    .index("by_subject_type", ["subjectUserId", "type"]),

  /** One row per (event, recipient); status only moves forward (KTD7). */
  deliveries: defineTable({
    neighborhoodId: v.id("neighborhoods"),
    eventId: v.id("events"),
    recipientId: v.id("users"),
    channel: vChannel,
    status: vDeliveryStatus,
    attempt: v.number(),
    dispatchedAt: v.optional(v.number()),
    /** Claim lease for the current attempt (KTD9). */
    claimedAttempt: v.optional(v.number()),
    leaseExpiresAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    errorCode: v.optional(vErrorCode),
    errorMessage: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_event", ["eventId"])
    .index("by_status", ["status"])
    .index("by_neighborhood_status", ["neighborhoodId", "status"]),

  /** At most one reminder per loan per day (R27). */
  reminders: defineTable({
    loanId: v.id("loans"),
    date: v.string(),
    deliveryId: v.id("deliveries"),
  }).index("by_loan_date", ["loanId", "date"]),

  notificationSettings: defineTable({
    userId: v.id("users"),
    channel: vChannel,
    /** Encrypted at rest, never returned to the browser (R23). */
    discordUrl: v.optional(vEnvelope),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  /** Single-use Discord tickets; only the SHA-256 hash is stored (KTD10). */
  discordTickets: defineTable({
    hash: v.string(),
    deliveryId: v.id("deliveries"),
    attempt: v.number(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  })
    .index("by_hash", ["hash"])
    .index("by_expires", ["expiresAt"]),

  /** n8n error-workflow reports, one per execution (KTD11). */
  workflowFailures: defineTable({
    workflowName: v.string(),
    executionId: v.string(),
    code: vErrorCode,
    message: v.optional(v.string()),
  }).index("by_execution", ["executionId"]),
});
