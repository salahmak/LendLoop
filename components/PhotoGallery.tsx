"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Category } from "@/convex/lib/categories";
import { Icon, ToolArt } from "./Icon";

type Photo = { id: string; isCover: boolean; thumb: string; full: string };

/**
 * The top of a tool page: the whole photo, never cropped, a strip to switch
 * between photos, and a full-screen viewer to zoom in. Plain <img> elements
 * for the same reason as ToolImage.
 */
export function PhotoGallery({
  name,
  category,
  photos,
  addHref,
}: {
  name: string;
  category: Category;
  photos: Photo[];
  /** The owner's link to add a photo when there is none. */
  addHref: string | null;
}) {
  // Open on the cover; with no photos findIndex gives -1, hence the max.
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      photos.findIndex((p) => p.isCover),
    ),
  );
  const [viewing, setViewing] = useState(false);

  if (photos.length === 0) {
    return (
      <div className="detail-hero">
        <ToolArt category={category} />
        {addHref ? (
          <Link className="ph" href={addHref}>
            Add a photo
          </Link>
        ) : (
          <span className="ph">No photo yet</span>
        )}
      </div>
    );
  }

  const current = Math.min(index, photos.length - 1);
  const photo = photos[current];
  return (
    <>
      <div className="detail-hero">
        {/* The blurred thumbnail fills the space beside a photo of another shape. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="photo backdrop" src={photo.thumb} alt="" />
        <button
          type="button"
          className="hero-photo"
          onClick={() => setViewing(true)}
          aria-label={`Open photo ${current + 1} of ${photos.length} full screen`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="photo whole" src={photo.full} alt="" />
        </button>
      </div>
      {photos.length > 1 && (
        <div className="photo-strip">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              aria-label={`Show photo ${i + 1}`}
              aria-pressed={i === current}
              onClick={() => setIndex(i)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.thumb} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {viewing && (
        <PhotoViewer
          name={name}
          photos={photos}
          index={current}
          onIndex={setIndex}
          onClose={() => setViewing(false)}
        />
      )}
    </>
  );
}

/** Where to zoom in, as a fraction of the photo's width and height, and how wide to draw it. */
type Zoom = { x: number; y: number; width: number };

/**
 * Full screen on the native <dialog> (focus trap, Escape to close). Clicking
 * the photo zooms in around that point, to at least twice the fitted size;
 * the arrow keys move between photos.
 */
function PhotoViewer({
  name,
  photos,
  index,
  onIndex,
  onClose,
}: {
  name: string;
  photos: Photo[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const count = photos.length;
  const several = count > 1;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // Once zoomed, scroll so the point that was clicked sits in the middle.
  useLayoutEffect(() => {
    const box = stage.current;
    const img = image.current;
    if (!box || !img || !zoom) return;
    box.scrollLeft = img.offsetLeft + img.offsetWidth * zoom.x - box.clientWidth / 2;
    box.scrollTop = img.offsetTop + img.offsetHeight * zoom.y - box.clientHeight / 2;
  }, [zoom]);

  /** Zooms in around (x, y) of the photo as drawn now, or back out. */
  const toggleZoom = (x: number, y: number) => {
    const img = image.current;
    if (zoom || !img) {
      setZoom(null);
      return;
    }
    setZoom({ x, y, width: Math.max(img.naturalWidth, img.clientWidth * 2) });
  };

  const go = (step: number) => {
    setZoom(null);
    onIndex((index + step + count) % count);
  };

  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label={`Photos of ${name}`}
      onClose={onClose}
      onKeyDown={(e) => {
        if (!several) return;
        if (e.key === "ArrowLeft") go(-1);
        if (e.key === "ArrowRight") go(1);
      }}
    >
      <div ref={stage} className={zoom ? "viewer-stage zoomed" : "viewer-stage"}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={image}
          src={photos[index].full}
          alt={`${name}, photo ${index + 1} of ${count}`}
          style={zoom ? { width: zoom.width } : undefined}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            toggleZoom((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
          }}
        />
      </div>
      <div className="viewer-bar">
        <span className="tnum">
          {index + 1} / {count}
        </span>
        <button
          type="button"
          className="btn btn-sm viewer-btn"
          onClick={() => toggleZoom(0.5, 0.5)}
        >
          {zoom ? "Fit to screen" : "Zoom in"}
        </button>
        <button
          type="button"
          className="iconbtn viewer-btn"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="x" />
        </button>
      </div>
      {several && (
        <>
          <button
            type="button"
            className="iconbtn viewer-btn viewer-nav prev"
            aria-label="Previous photo"
            onClick={() => go(-1)}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="iconbtn viewer-btn viewer-nav next"
            aria-label="Next photo"
            onClick={() => go(1)}
          >
            <Icon name="chev" />
          </button>
        </>
      )}
    </dialog>
  );
}
