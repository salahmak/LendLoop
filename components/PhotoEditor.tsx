"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, photoName } from "@/convex/lib/photos";
import { ErrorAlert } from "./bits";
import { UserError } from "./errors";
import { plural } from "./format";
import { Icon } from "./Icon";
import { useToast } from "./Toast";
import { useRun } from "./useRun";

type Tool = NonNullable<FunctionReturnType<typeof api.tools.getTool>>;

/** Longest side and JPEG quality of the photo, and of its thumbnail for lists. */
const FULL = { maxSide: 1600, quality: 0.85 };
const THUMB = { maxSide: 600, quality: 0.8 };

/** Draws the image at most `maxSide` px on its longest side and encodes a JPEG. */
async function encode(bitmap: ImageBitmap, { maxSide, quality }: typeof FULL): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
  if (!blob) throw new UserError("We couldn't prepare that image. Try another photo.");
  if (blob.size > MAX_PHOTO_BYTES)
    throw new UserError("That photo is too large, even after resizing.");
  return blob;
}

/**
 * Re-encodes the photo in the browser before it leaves the device: drops the
 * EXIF data (GPS position, camera serial) and applies the camera's rotation.
 * Makes two sizes: the photo (1600 px) and a thumbnail (600 px) for lists, so
 * a list never downloads the full photo.
 */
async function prepare(file: File) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new UserError("We couldn't read that image. Try a JPEG or PNG photo.");
  });
  try {
    return { full: await encode(bitmap, FULL), thumb: await encode(bitmap, THUMB) };
  } finally {
    bitmap.close();
  }
}

async function put(url: string, body: Blob) {
  // Straight to the bucket: the bytes never pass through Convex or Next.js.
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body,
  }).catch(() => null);
  if (!res?.ok) throw new UserError("The upload didn't go through. Try again.");
}

/**
 * Uploads photos to a tool, one after another: the server holds one pending
 * upload per tool. Each photo goes up as two JPEGs straight to the bucket.
 * Returns the new photos' names, in order.
 */
export function useUploadPhotos() {
  const startUpload = useMutation(api.photos.startUpload);
  const finishUpload = useMutation(api.photos.finishUpload);
  return async (toolId: Id<"tools">, files: File[]) => {
    const names: string[] = [];
    for (const file of files) {
      const { full, thumb } = await prepare(file);
      const urls = await startUpload({ toolId, size: full.size, thumbSize: thumb.size });
      await Promise.all([put(urls.uploadUrl, full), put(urls.thumbUploadUrl, thumb)]);
      await finishUpload({ toolId, photo: urls.photo });
      names.push(photoName(urls.photo));
    }
    return names;
  };
}

const PHOTO_NOTE =
  "Location and camera details are removed before upload. The other photos are for members only. Keep house numbers, faces and car plates out of the shot.";

/** The photo grid of the edit and new-listing pages: the photos, the cover marked, then "Add photos". */
function PhotoGrid({
  photos,
  cover,
  busy,
  onAdd,
  onMakeCover,
  onRemove,
}: {
  photos: { key: string; src: string }[];
  /** Index of the cover photo. */
  cover: number;
  busy: boolean;
  onAdd: (files: File[]) => void;
  onMakeCover: (index: number) => void;
  onRemove: (index: number) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const room = MAX_PHOTOS - photos.length;
  return (
    <>
      <ul className="photo-grid">
        {photos.map((photo, i) => (
          <li key={photo.key}>
            <span className="tile">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="photo" src={photo.src} alt="" loading="lazy" />
              {i === cover && <span className="badge">Cover</span>}
            </span>
            <span className="photo-actions">
              {i !== cover && (
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  disabled={busy}
                  aria-label={`Make photo ${i + 1} the cover`}
                  onClick={() => onMakeCover(i)}
                >
                  Make cover
                </button>
              )}
              <button
                type="button"
                className="btn btn-quiet btn-sm danger"
                disabled={busy}
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => onRemove(i)}
              >
                Remove
              </button>
            </span>
          </li>
        ))}
        {room > 0 && (
          <li>
            <button
              type="button"
              className="tile photo-add"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              <Icon name="plus" />
              {busy ? "Uploading…" : "Add photos"}
            </button>
          </li>
        )}
      </ul>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []).slice(0, room);
          e.target.value = "";
          if (files.length > 0) onAdd(files);
        }}
      />
      <p className="small muted">
        {plural(photos.length, "photo")} of {MAX_PHOTOS}. The cover is the one shown in lists.
      </p>
    </>
  );
}

/** The owner's photo controls on the edit page (ADR 0007). */
export function PhotoEditor({ tool }: { tool: Tool }) {
  const upload = useUploadPhotos();
  const removePhoto = useMutation(api.photos.removePhoto);
  const setCoverPhoto = useMutation(api.photos.setCoverPhoto);
  const setMembersOnly = useMutation(api.photos.setPhotoMembersOnly);
  const toast = useToast();
  const { run, busy, error } = useRun();
  const toolId = tool._id;

  return (
    <section className="pad photo-editor" aria-label="Photos">
      {error && <ErrorAlert title="We couldn't update the photos" message={error} />}
      <PhotoGrid
        photos={tool.photos.map((photo) => ({ key: photo.id, src: photo.thumb }))}
        cover={tool.photos.findIndex((photo) => photo.isCover)}
        busy={busy}
        onAdd={(files) =>
          run(
            () => upload(toolId, files),
            () => toast(files.length === 1 ? "Photo added." : `${files.length} photos added.`),
          )
        }
        onMakeCover={(i) =>
          run(
            () => setCoverPhoto({ toolId, photo: tool.photos[i].id }),
            () => toast("Cover photo changed."),
          )
        }
        onRemove={(i) =>
          run(
            () => removePhoto({ toolId, photo: tool.photos[i].id }),
            () => toast("Photo removed."),
          )
        }
      />
      <label className="switch-label" style={{ justifyContent: "space-between" }}>
        Show the cover photo on the public page
        <span className="switch">
          <input
            type="checkbox"
            checked={!tool.photoMembersOnly}
            disabled={busy}
            onChange={(e) => {
              const membersOnly = !e.target.checked;
              void run(() => setMembersOnly({ toolId, membersOnly }));
            }}
          />
          <span />
        </span>
      </label>
      <p className="small muted">{PHOTO_NOTE}</p>
    </section>
  );
}

type Picked = { file: File; url: string };

/**
 * Photos picked on the new-listing page, before the tool exists. Each shows
 * as a local preview (an object URL made once per file and revoked when the
 * file is removed or the page closes); the page uploads them once the
 * listing is created.
 */
export function PhotoPicker({
  onChange,
}: {
  onChange: (picked: { files: File[]; cover: number }) => void;
}) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [cover, setCover] = useState(0);
  const latest = useRef(picked);
  useEffect(() => {
    latest.current = picked;
  }, [picked]);
  useEffect(() => () => latest.current.forEach(({ url }) => URL.revokeObjectURL(url)), []);

  const update = (next: Picked[], nextCover = cover) => {
    setPicked(next);
    setCover(nextCover);
    onChange({ files: next.map(({ file }) => file), cover: nextCover });
  };

  return (
    <section className="pad photo-editor" aria-label="Photos">
      <PhotoGrid
        photos={picked.map(({ url }) => ({ key: url, src: url }))}
        cover={cover}
        busy={false}
        onAdd={(files) =>
          update([...picked, ...files.map((file) => ({ file, url: URL.createObjectURL(file) }))])
        }
        onMakeCover={(i) => update(picked, i)}
        onRemove={(i) => {
          URL.revokeObjectURL(picked[i].url);
          // The cover keeps pointing at the same photo; removing it makes the first one the cover.
          update(
            picked.filter((_, j) => j !== i),
            i === cover ? 0 : i < cover ? cover - 1 : cover,
          );
        }}
      />
      <p className="small muted">{PHOTO_NOTE}</p>
    </section>
  );
}
