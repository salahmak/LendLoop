/**
 * Photo helpers shared by tools, loans and photos (ADR 0007). Safe to import in the browser.
 *
 * A tool keeps a list of photo ids and which one is the cover. An id is the object key
 * without its extension: the full photo is `<id>.jpg`, its thumbnail
 * `<id>-thumb.jpg`. Pages name a photo by the id's last segment, which is
 * random, so a photo's URL never changes and browsers can cache it.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS = 8;

export type PhotoSize = "full" | "thumb";

export const photoObjectKey = (photo: string, size: PhotoSize) =>
  size === "thumb" ? `${photo}-thumb.jpg` : `${photo}.jpg`;

/** The part of a photo id that pages and mutations use to name it. */
export const photoName = (photo: string) => photo.split("/").pop()!;

/** The photo id whose last segment is `name`, if the tool has it. */
export const findPhoto = (tool: Doc<"tools">, name: string) =>
  tool.photos?.find((photo) => photoName(photo) === name);

/** The app path that serves one size of a photo (app/photos/[toolId]/route.ts). */
function photoPath(toolId: Id<"tools">, photo: string, size: PhotoSize) {
  return `/photos/${toolId}?p=${photoName(photo)}&size=${size}`;
}

/** The cover photo's id: the one the owner chose, or the first photo. */
export function coverPhoto(tool: Doc<"tools">): string | undefined {
  const photos = tool.photos ?? [];
  return tool.coverPhoto && photos.includes(tool.coverPhoto) ? tool.coverPhoto : photos[0];
}

/** The cover photo's thumbnail, for lists and cards. */
export function coverThumb(tool: Doc<"tools">): string | null {
  const cover = coverPhoto(tool);
  return cover ? photoPath(tool._id, cover, "thumb") : null;
}

/** Every photo in the owner's order, for the tool page and the editor. */
export function photoViews(tool: Doc<"tools">) {
  const cover = coverPhoto(tool);
  return (tool.photos ?? []).map((photo) => ({
    id: photoName(photo),
    isCover: photo === cover,
    thumb: photoPath(tool._id, photo, "thumb"),
    full: photoPath(tool._id, photo, "full"),
  }));
}

/** Deletes both sizes of these photos from the bucket, shortly after. */
export async function deletePhotoObjects(ctx: MutationCtx, photos: string[]) {
  if (photos.length === 0) return;
  const keys = photos.flatMap((photo) => [
    photoObjectKey(photo, "full"),
    photoObjectKey(photo, "thumb"),
  ]);
  await ctx.scheduler.runAfter(0, internal.photos.deleteObjects, { keys });
}

/** Unlinks all of a tool's photos now and deletes them from the bucket. */
export async function dropPhotos(ctx: MutationCtx, tool: Doc<"tools">) {
  if (!tool.photos?.length) return;
  await ctx.db.patch(tool._id, { photos: undefined, coverPhoto: undefined });
  await deletePhotoObjects(ctx, tool.photos);
}
