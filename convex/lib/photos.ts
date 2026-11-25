/** Photo helpers shared by tools, loans and photos (ADR 0007). Safe to import in the browser. */
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** The app path that serves a tool's photo; `v` (the key's random part) changes with each photo. */
export function photoPath(tool: Doc<"tools">): string | null {
  if (!tool.photoKey) return null;
  const version = tool.photoKey
    .split("/")
    .pop()!
    .replace(/\.jpg$/, "");
  return `/photos/${tool._id}?v=${version}`;
}

/** Unlinks the photo now and deletes the object from the bucket shortly after. */
export async function dropPhoto(ctx: MutationCtx, tool: Doc<"tools">) {
  if (!tool.photoKey) return;
  await ctx.db.patch(tool._id, { photoKey: undefined });
  await ctx.scheduler.runAfter(0, internal.photos.deleteObject, { key: tool.photoKey });
}
