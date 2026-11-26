/**
 * Tool photos in an S3 bucket (ADR 0007). The bytes never pass through
 * Convex: the browser uploads to presigned URLs and loads photos from
 * short-lived presigned links. Convex only decides who gets a link.
 *
 * Upload: startUpload (signed PUTs for one JPEG and its thumbnail, of the
 *   declared sizes) -> browser PUTs both -> finishUpload (the pending photo
 *   joins the list) -> checkUpload (drops it if either object is missing).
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
import {
  deletePhotoObjects,
  findPhoto,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  photoObjectKey,
  type PhotoSize,
} from "./lib/photos";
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

const vSize = v.union(v.literal("full"), v.literal("thumb"));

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

function assertRoomForPhoto(tool: Doc<"tools">) {
  if ((tool.photos?.length ?? 0) >= MAX_PHOTOS) {
    throw appError("INVALID_INPUT", `A listing can have at most ${MAX_PHOTOS} photos.`);
  }
}

function assertPhotoSize(size: number) {
  if (!Number.isInteger(size) || size < 1 || size > MAX_PHOTO_BYTES) {
    throw appError("INVALID_INPUT", "The photo must be at most 5 MB.");
  }
}

/** A 5-minute upload URL for exactly one JPEG of the declared size. */
const uploadUrl = (photo: string, size: PhotoSize, bytes: number) =>
  // Content type and length are signed: the bucket refuses any other upload.
  signed("PUT", photoObjectKey(photo, size), {
    forBrowser: true,
    expiresIn: UPLOAD_TTL_S,
    headers: { "content-type": PHOTO_TYPE, "content-length": String(bytes) },
  });

/** Step 1: upload URLs for the photo and its thumbnail. */
export const startUpload = memberMutation({
  args: { toolId: v.id("tools"), size: v.number(), thumbSize: v.number() },
  handler: async (ctx, { toolId, size, thumbSize }) => {
    assertRoomForPhoto(await ownTool(ctx, toolId));
    assertPhotoSize(size);
    assertPhotoSize(thumbSize);
    const photo = `tools/${toolId}/${toHex(crypto.getRandomValues(new Uint8Array(12)))}`;
    await ctx.db.patch(toolId, { pendingPhoto: photo });
    return {
      photo,
      uploadUrl: await uploadUrl(photo, "full", size),
      thumbUploadUrl: await uploadUrl(photo, "thumb", thumbSize),
    };
  },
});

/** Step 3: the browser finished uploading, so the pending photo joins the list. */
export const finishUpload = memberMutation({
  args: { toolId: v.id("tools"), photo: v.string() },
  handler: async (ctx, { toolId, photo }) => {
    const tool = await ownTool(ctx, toolId);
    if (tool.pendingPhoto !== photo) {
      throw appError("INVALID_INPUT", "This upload is no longer valid. Try again.");
    }
    assertRoomForPhoto(tool);
    await ctx.db.patch(toolId, {
      photos: [...(tool.photos ?? []), photo],
      pendingPhoto: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.photos.checkUpload, { toolId, photo });
  },
});

async function ownPhoto(ctx: MutationCtx & MemberCtx, toolId: Doc<"tools">["_id"], name: string) {
  const tool = await ownTool(ctx, toolId);
  const photo = findPhoto(tool, name);
  if (!photo) throw appError("NOT_FOUND", "That photo was already removed.");
  return { photos: tool.photos!, photo };
}

export const removePhoto = memberMutation({
  args: { toolId: v.id("tools"), photo: v.string() },
  handler: async (ctx, { toolId, photo: name }) => {
    const { photos, photo } = await ownPhoto(ctx, toolId, name);
    await ctx.db.patch(toolId, { photos: photos.filter((p) => p !== photo) });
    await deletePhotoObjects(ctx, [photo]);
  },
});

/** The cover is the first photo: the one lists, cards and the public page show. */
export const setCoverPhoto = memberMutation({
  args: { toolId: v.id("tools"), photo: v.string() },
  handler: async (ctx, { toolId, photo: name }) => {
    const { photos, photo } = await ownPhoto(ctx, toolId, name);
    await ctx.db.patch(toolId, { photos: [photo, ...photos.filter((p) => p !== photo)] });
  },
});

/** Opt-out of the public page (the photos still show to members). */
export const setPhotoMembersOnly = memberMutation({
  args: { toolId: v.id("tools"), membersOnly: v.boolean() },
  handler: async (ctx, { toolId, membersOnly }) => {
    await ownTool(ctx, toolId);
    await ctx.db.patch(toolId, { photoMembersOnly: membersOnly });
  },
});

/**
 * A short-lived link to one size of a tool's photo, or null when the caller
 * may not see it. Called by the app's /photos/[toolId] route with the
 * visitor's token.
 */
export const signedPhotoUrl = publicAction({
  args: { toolId: v.string(), photo: v.string(), size: vSize },
  handler: async (ctx, args): Promise<string | null> => {
    const key = await ctx.runQuery(internal.photos.viewableKey, args);
    if (!key) return null;
    return await signed("GET", key, {
      forBrowser: true,
      now: Math.floor(Date.now() / VIEW_WINDOW_MS) * VIEW_WINDOW_MS,
      expiresIn: (2 * VIEW_WINDOW_MS) / 1000,
      query: { "response-cache-control": "private, max-age=300" },
    });
  },
});

/**
 * Runs with the caller's identity. The public sees only the cover, and only
 * unless the owner opted out; members of the tool's neighborhood see all.
 */
export const viewableKey = internalQuery({
  args: { toolId: v.string(), photo: v.string(), size: vSize },
  handler: async (ctx, args) => {
    const toolId = ctx.db.normalizeId("tools", args.toolId);
    const tool = toolId && (await ctx.db.get(toolId));
    if (!tool || tool.deletedAt !== undefined) return null;
    const photo = findPhoto(tool, args.photo);
    if (!photo) return null;
    const key = photoObjectKey(photo, args.size);
    const [cover] = tool.photos ?? [];
    if (photo === cover && !tool.photoMembersOnly) return key;
    const member = await currentMember(ctx);
    return member?.neighborhoodId === tool.neighborhoodId ? key : null;
  },
});

/** Drops a photo when either of its uploads never arrived. */
export const checkUpload = internalAction({
  args: { toolId: v.id("tools"), photo: v.string() },
  handler: async (ctx, { toolId, photo }) => {
    const [full, thumb] = await Promise.all([
      s3Fetch("HEAD", photoObjectKey(photo, "full")),
      s3Fetch("HEAD", photoObjectKey(photo, "thumb")),
    ]);
    if (full.status === 404 || thumb.status === 404) {
      await ctx.runMutation(internal.photos.unlinkMissing, { toolId, photo });
    }
  },
});

export const unlinkMissing = internalMutation({
  args: { toolId: v.id("tools"), photo: v.string() },
  handler: async (ctx, { toolId, photo }) => {
    const tool = await ctx.db.get(toolId);
    if (!tool?.photos?.includes(photo)) return;
    await ctx.db.patch(toolId, { photos: tool.photos.filter((p) => p !== photo) });
    await deletePhotoObjects(ctx, [photo]);
  },
});

export const deleteObjects = internalAction({
  args: { keys: v.array(v.string()) },
  handler: async (_ctx, { keys }) => {
    await Promise.all(keys.map((key) => s3Fetch("DELETE", key)));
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
