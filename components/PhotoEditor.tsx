"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef } from "react";
import { api } from "@/convex/_generated/api";
import { MAX_PHOTO_BYTES } from "@/convex/lib/photos";
import { ErrorAlert } from "./bits";
import { UserError } from "./errors";
import { Icon } from "./Icon";
import { useToast } from "./Toast";
import { ToolImage } from "./ToolImage";
import { useRun } from "./useRun";

type Tool = NonNullable<FunctionReturnType<typeof api.tools.getTool>>;

const MAX_SIDE = 1600;

/**
 * Re-encodes the photo in the browser before it leaves the device: drops the
 * EXIF data (GPS position, camera serial), applies the camera's rotation and
 * shrinks it to at most 1600 px on the longest side.
 */
async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new UserError("We couldn't read that image. Try a JPEG or PNG photo.");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw new UserError("We couldn't prepare that image. Try another photo.");
  if (blob.size > MAX_PHOTO_BYTES)
    throw new UserError("That photo is too large, even after resizing.");
  return blob;
}

/** The owner's photo controls on the edit page (ADR 0007). */
export function PhotoEditor({ tool }: { tool: Tool }) {
  const startUpload = useMutation(api.photos.startUpload);
  const finishUpload = useMutation(api.photos.finishUpload);
  const removePhoto = useMutation(api.photos.removePhoto);
  const setMembersOnly = useMutation(api.photos.setPhotoMembersOnly);
  const toast = useToast();
  const { run, busy, error } = useRun();
  const picker = useRef<HTMLInputElement>(null);
  const toolId = tool._id;

  const upload = (file: File) =>
    run(
      async () => {
        const photo = await toJpeg(file);
        const { key, uploadUrl } = await startUpload({ toolId, size: photo.size });
        // Straight to the bucket: the bytes never pass through Convex or Next.js.
        const put = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "image/jpeg" },
          body: photo,
        }).catch(() => null);
        if (!put?.ok) throw new UserError("The upload didn't go through. Try again.");
        await finishUpload({ toolId, key });
      },
      () => toast("Photo saved."),
    );

  return (
    <section className="pad photo-editor" aria-label="Photo">
      <span className="tile">
        <ToolImage category={tool.category} photoUrl={tool.photoUrl} eager />
      </span>
      <div className="photo-controls">
        {error && <ErrorAlert title="We couldn't update the photo" message={error} />}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <Icon name="plus" />
            {tool.photoUrl ? "Replace photo" : "Add a photo"}
          </button>
          {tool.photoUrl && (
            <button
              type="button"
              className="btn btn-quiet btn-sm danger"
              disabled={busy}
              onClick={() =>
                run(
                  () => removePhoto({ toolId }),
                  () => toast("Photo removed."),
                )
              }
            >
              Remove
            </button>
          )}
        </div>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
        <label className="switch-label" style={{ justifyContent: "space-between" }}>
          Show the photo on the public page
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
        <p className="small muted">
          Location and camera details are removed before upload. Public photos can be seen by
          anyone, so keep house numbers, faces and car plates out of the shot.
        </p>
      </div>
    </section>
  );
}
