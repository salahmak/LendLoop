# ADR 0007: Tool photos in S3-compatible storage, through presigned URLs

- Status: accepted
- Date: 2026-11-26

**In one sentence:** Owners upload photos straight from the browser to a private bucket through 5-minute presigned URLs. Visitors load them through `/photos/<toolId>?p=<photo>&size=full|thumb`, which redirects to a short-lived signed link, and Convex decides who gets that link.

## Context

The brief lists four fields for a listing (name, category, condition, short description) and says nothing about photos. A drawing per category makes every drill look the same, so we add optional photos, up to 8 per tool. It also shows how the app handles file storage.

Three things shape the design:

- **Big files don't belong in Convex mutations or in Next.js requests.** They should go straight from the browser to object storage.
- **A photo can identify its owner.** A phone photo carries GPS coordinates in its EXIF data, and the picture itself can show a house number, a face or a car plate. The public page must not leak owner details (R1).
- **The bucket must stay private.** A public-read bucket would let anyone list or hotlink every photo, including ones the owner hid from the public page.

## Decision

1. **Storage.** An S3-compatible bucket: MinIO in compose, AWS S3 or Cloudflare R2 in production. The code speaks plain S3 with Signature V4 (`convex/lib/s3.ts`, about 100 lines on Web Crypto, tested against AWS's published example), so changing provider means changing env vars only.
2. **Several photos, one cover.** A tool keeps its photo ids in the order they were added (`tools.photos`) and which one is the cover (`tools.coverPhoto`, the first photo when unset or removed). Lists, cards and the public page show only the cover; the tool page shows them all and opens on the cover. **Make cover** marks a photo without moving it.
3. **Upload in three steps.**
   - `photos.startUpload` (owner only, while the tool has fewer than 8 photos) issues two PUT URLs, valid for 5 minutes, for one new photo id: `<id>.jpg` and `<id>-thumb.jpg`. Each is signed over `content-type: image/jpeg` and the exact `content-length` the browser declared (at most 5 MB). The bucket refuses any other type or size (verified: 403).
   - The browser PUTs both straight to the bucket.
   - `photos.finishUpload` accepts only the id it handed out last, adds it to the list, and schedules a check: both objects must exist, otherwise the photo is dropped.
4. **The browser cleans the photo and makes the thumbnail.** Before upload it redraws the image on a canvas and encodes two JPEGs: the photo at most 1600 px on its longest side, and a 600 px thumbnail. Redrawing drops all EXIF data (GPS position, camera serial) and applies the camera's rotation. A 3000 × 2000 test photo with GPS tags arrived as 1600 × 1067, 14 KB, with no EXIF. Lists download only thumbnails (about 10 to 50 KB each), never the full photo.
5. **Reading through a redirect.** Pages use the stable path `/photos/<toolId>?p=<photo>&size=full|thumb`, where `<photo>` is the id's random last segment, so a photo's URL never changes. That Next.js route passes the visitor's Clerk token, if any, to the `photos.signedPhotoUrl` Convex action:
   - an internal query, run with the caller's identity, decides whether this visitor may see the photo;
   - if so, the action signs a GET link and the route answers 302 to it.
     Links are signed for fixed 5-minute windows, so a photo keeps the same URL within a window and the browser can cache it. Each link stays valid for 5 to 10 minutes.
6. **Who sees a photo: opt-out for the cover.** The cover shows on the public page by default; the owner can untick "Show the cover photo on the public page". The other photos are for members of the tool's neighborhood only. The edit page says that location data is removed and asks owners to keep house numbers, faces and plates out of the shot.
7. **Deleting.** Removing a photo, deleting the listing or an admin removing it all delete both objects from the bucket, not just the reference.
8. **Looking at a photo.** The tool page shows the whole photo over a blurred copy of its thumbnail, never cropped. Clicking it opens a full-screen viewer on the native `<dialog>`: click or **Zoom in** to see it at least twice the fitted size around that point, arrow keys to move between photos, Escape to close.

## Why the public page shows photos at all

The brief says the public page shows "name and category only, no owner details". Showing the cover photo by default goes beyond that on purpose: the product owner preferred an inviting landing page. Only the cover is public; the other photos never are. These protections keep the intent of "no owner details":

- the location data is stripped;
- the owner sees a warning and can hide the photo with one switch;
- every public link expires within 10 minutes.

To follow the brief to the letter, set `photoMembersOnly` to true by default. That's a one-line change in `convex/photos.ts` and `convex/tools.ts`.

## Alternatives considered

- **Convex file storage.** Simpler: no extra service and no signing code. But `getUrl` links don't expire, so anyone holding one sees the photo forever, and limits can only be checked after the upload. Members-only photos would need a custom HTTP action anyway.
- **Signed links in a reactive query.** Convex caches query results, and an open page would keep showing a link after it expired. The redirect route signs a fresh link for every image load.
- **Server-side thumbnails** (an image service such as imgproxy, or a function on upload) would also handle clients that send odd sizes, but add a container or a pipeline. The browser already redraws every photo to strip EXIF, so drawing it a second time at 600 px costs nothing.
- **Presigned POST policies** enforce a size range rather than an exact size. Signing `content-length` into a PUT gives the same protection, and every S3-compatible server supports it.
- **Official MinIO images.** MinIO stopped publishing Docker images in October 2025 and archived the project in 2026. Compose uses Chainguard's build from source, pinned by digest.

## Consequences

- **One more container, and its key is not least-privilege.** Convex signs with MinIO's root key. In production this is an IAM user or role allowed only `GetObject`, `PutObject` and `DeleteObject` on the photos bucket.
- **Orphans are possible.** An upload that is never finished leaves an object behind. In production, a lifecycle rule that removes untagged objects after a day (or an `uploads/` prefix copied on finish) cleans them up.
- **Each image load costs a Convex action call.** Browsers cache the redirect for 60 seconds and the image for 5 minutes. With heavy traffic, a CDN with signed cookies (CloudFront) would replace the redirect.
- **The browser decides the final bytes.** A modified client could skip EXIF stripping for its own photo, or upload a large "thumbnail". The bucket still enforces type, size (5 MB) and key. Stripping on the server would need an image-processing step, such as a Lambda on upload.
