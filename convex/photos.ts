/**
 * Tool photos in an S3 bucket (ADR 0007). The bytes never pass through
 * Convex: the browser uploads to a presigned URL and loads photos from
 * short-lived presigned links. Convex only decides who gets a link.
 *
 * Upload: startUpload (signed PUT for one JPEG of the declared size)
 *   -> browser PUTs to the bucket -> finishUpload (pending key becomes the photo)
 *   -> checkUpload (confirms the object exists, deletes the replaced one).
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { currentMember, memberMutation, publicAction, type MemberCtx } from "./lib/access";
import { appError } from "./lib/errors";
import { toHex } from "./lib/hmac";
import { dropPhoto, MAX_PHOTO_BYTES } from "./lib/photos";
import { objectUrl, presign, s3Config } from "./lib/s3";
import { getActiveTool } from "./lib/tools";

const PHOTO_TYPE = "image/jpeg";
const UPLOAD_TTL_S = 5 * 60;
/**
 * Read links are signed for a fixed 5-minute window, so the same photo gets
 * the same URL inside a window and the browser can cache it. Each link stays
 * valid for at least 5 more minutes after it is handed out.
 */
const VIEW_WINDOW_MS = 5 * 60 * 1000;

type SignOptions = {
  forBrowser?: boolean;
  expiresIn: number;
  now?: number;
  headers?: Record<string, string>;
  query?: Record<string, string>;
};

/** A presigned URL for one object; `key` "" means the bucket itself. */
async function signed(method: "GET" | "HEAD" | "PUT" | "DELETE", key: string, opts: SignOptions) {
  const s3 = s3Config();
  return await presign({
    method,
    url: objectUrl(opts.forBrowser ? s3.publicEndpoint : s3.endpoint, s3.bucket, key),
    accessKeyId: s3.accessKeyId,
    secretAccessKey: s3.secretAccessKey,
    expiresIn: opts.expiresIn,
    now: opts.now ?? Date.now(),
    headers: opts.headers,
    query: opts.query,
  });
}

/** Calls the bucket server from an action, on the compose network. */
async function s3Fetch(method: "HEAD" | "PUT" | "DELETE", key: string) {
  return await fetch(await signed(method, key, { expiresIn: 60 }), { method });
}

async function ownTool(ctx: MutationCtx & MemberCtx, toolId: Doc<"tools">["_id"]) {
  const tool = await getActiveTool(ctx, toolId);
  if (tool.ownerId !== ctx.user._id) throw appError("FORBIDDEN");
  return tool;
}

/** Step 1: a 5-minute upload URL for exactly one JPEG of the declared size. */
export const startUpload = memberMutation({
  args: { toolId: v.id("tools"), size: v.number() },
  handler: async (ctx, { toolId, size }) => {
    await ownTool(ctx, toolId);
    if (!Number.isInteger(size) || size < 1 || size > MAX_PHOTO_BYTES) {
      throw appError("INVALID_INPUT", "The photo must be at most 5 MB.");
    }
    const key = `tools/${toolId}/${toHex(crypto.getRandomValues(new Uint8Array(12)))}.jpg`;
    await ctx.db.patch(toolId, { pendingPhotoKey: key });
    // Content type and length are signed: the bucket refuses any other upload.
    const uploadUrl = await signed("PUT", key, {
      forBrowser: true,
      expiresIn: UPLOAD_TTL_S,
      headers: { "content-type": PHOTO_TYPE, "content-length": String(size) },
    });
    return { key, uploadUrl };
  },
});

/** Step 3: the browser finished uploading, so the pending key becomes the photo. */
export const finishUpload = memberMutation({
  args: { toolId: v.id("tools"), key: v.string() },
  handler: async (ctx, { toolId, key }) => {
    const tool = await ownTool(ctx, toolId);
    if (tool.pendingPhotoKey !== key) {
      throw appError("INVALID_INPUT", "This upload is no longer valid. Try again.");
    }
    await ctx.db.patch(toolId, { photoKey: key, pendingPhotoKey: undefined });
    await ctx.scheduler.runAfter(0, internal.photos.checkUpload, {
      toolId,
      key,
      replacedKey: tool.photoKey,
    });
  },
});

export const removePhoto = memberMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    await dropPhoto(ctx, await ownTool(ctx, toolId));
  },
});

/** Opt-out of the public page (the photo still shows to members). */
export const setPhotoMembersOnly = memberMutation({
  args: { toolId: v.id("tools"), membersOnly: v.boolean() },
  handler: async (ctx, { toolId, membersOnly }) => {
    await ownTool(ctx, toolId);
    await ctx.db.patch(toolId, { photoMembersOnly: membersOnly });
  },
});

/**
 * A short-lived link to a tool's photo, or null when the caller may not see
 * it. Called by the app's /photos/[toolId] route with the visitor's token.
 */
export const signedPhotoUrl = publicAction({
  args: { toolId: v.string() },
  handler: async (ctx, { toolId }): Promise<string | null> => {
    const key = await ctx.runQuery(internal.photos.viewableKey, { toolId });
    if (!key) return null;
    return await signed("GET", key, {
      forBrowser: true,
      now: Math.floor(Date.now() / VIEW_WINDOW_MS) * VIEW_WINDOW_MS,
      expiresIn: (2 * VIEW_WINDOW_MS) / 1000,
      query: { "response-cache-control": "private, max-age=300" },
    });
  },
});

/** Runs with the caller's identity: public photos for anyone, the rest for members. */
export const viewableKey = internalQuery({
  args: { toolId: v.string() },
  handler: async (ctx, args) => {
    const toolId = ctx.db.normalizeId("tools", args.toolId);
    const tool = toolId && (await ctx.db.get(toolId));
    if (!tool?.photoKey || tool.deletedAt !== undefined) return null;
    if (!tool.photoMembersOnly) return tool.photoKey;
    const member = await currentMember(ctx);
    return member?.neighborhoodId === tool.neighborhoodId ? tool.photoKey : null;
  },
});

/** Drops a photo whose upload never arrived, and deletes the photo it replaced. */
export const checkUpload = internalAction({
  args: { toolId: v.id("tools"), key: v.string(), replacedKey: v.optional(v.string()) },
  handler: async (ctx, { toolId, key, replacedKey }) => {
    const head = await s3Fetch("HEAD", key);
    if (head.status === 404) await ctx.runMutation(internal.photos.unlinkMissing, { toolId, key });
    if (replacedKey) await s3Fetch("DELETE", replacedKey);
  },
});

export const unlinkMissing = internalMutation({
  args: { toolId: v.id("tools"), key: v.string() },
  handler: async (ctx, { toolId, key }) => {
    const tool = await ctx.db.get(toolId);
    if (tool?.photoKey === key) await ctx.db.patch(toolId, { photoKey: undefined });
  },
});

export const deleteObject = internalAction({
  args: { key: v.string() },
  handler: async (_ctx, { key }) => {
    await s3Fetch("DELETE", key);
  },
});

/** Creates the bucket if needed. convex-init runs it; it waits for MinIO to start. */
export const ensureBucket = internalAction({
  args: {},
  handler: async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        const head = await s3Fetch("HEAD", "");
        if (head.ok) return "bucket exists";
        const put = await s3Fetch("PUT", "");
        if (put.ok) return "bucket created";
        throw new Error(`creating the bucket failed with ${put.status}`);
      } catch (error) {
        if (attempt === 30) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  },
});
