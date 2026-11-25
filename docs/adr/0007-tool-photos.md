# ADR 0007: Tool photos in S3-compatible storage, through presigned URLs

- Status: accepted
- Date: 2026-11-26

**In one sentence:** Owners upload a photo straight from the browser to a private bucket through a 5-minute presigned URL. Visitors load it through `/photos/<toolId>`, which redirects to a short-lived signed link, and Convex decides who gets that link.

## Context

The brief lists four fields for a listing (name, category, condition, short description) and says nothing about photos. A drawing per category makes every drill look the same, so we add an optional photo. It also shows how the app handles file storage.

Three things shape the design:

- **Big files don't belong in Convex mutations or in Next.js requests.** They should go straight from the browser to object storage.
- **A photo can identify its owner.** A phone photo carries GPS coordinates in its EXIF data, and the picture itself can show a house number, a face or a car plate. The public page must not leak owner details (R1).
- **The bucket must stay private.** A public-read bucket would let anyone list or hotlink every photo, including ones the owner hid from the public page.

## Decision

1. **Storage.** An S3-compatible bucket: MinIO in compose, AWS S3 or Cloudflare R2 in production. The code speaks plain S3 with Signature V4 (`convex/lib/s3.ts`, about 100 lines on Web Crypto, tested against AWS's published example), so changing provider means changing env vars only.
2. **Upload in three steps.**
   - `photos.startUpload` (owner only) issues a PUT URL that is valid for 5 minutes, for one new key, and signed over `content-type: image/jpeg` and the exact `content-length` the browser declared (at most 5 MB). The bucket refuses any other type or size (verified: 403).
   - The browser PUTs the bytes straight to the bucket.
   - `photos.finishUpload` accepts only the key it handed out last, links it, and schedules a check: the object must exist (otherwise the link is dropped) and the photo it replaced is deleted.
3. **The browser cleans the photo first.** Before upload it redraws the image on a canvas and encodes a new JPEG of at most 1600 px. That drops all EXIF data (GPS position, camera serial), applies the camera's rotation and shrinks the file. A 3000 × 2000 test photo with GPS tags arrived as 1600 × 1067, 14 KB, with no EXIF.
4. **Reading through a redirect.** Pages use the stable path `/photos/<toolId>?v=<version>`. That Next.js route passes the visitor's Clerk token, if any, to the `photos.signedPhotoUrl` Convex action:
   - an internal query, run with the caller's identity, decides whether this visitor may see the photo;
   - if so, the action signs a GET link and the route answers 302 to it.
     Links are signed for fixed 5-minute windows, so a photo keeps the same URL within a window and the browser can cache it. Each link stays valid for 5 to 10 minutes.
5. **Who sees a photo: opt-out.** A photo shows on the public page by default. The owner can untick "Show the photo on the public page", and members still see it. The edit page says that location data is removed and asks owners to keep house numbers, faces and plates out of the shot.
6. **Deleting.** Removing a photo, replacing it, deleting the listing or an admin removing it all delete the object from the bucket, not just the reference.

## Why the public page shows photos at all

The brief says the public page shows "name and category only, no owner details". Showing photos by default goes beyond that on purpose: the product owner preferred an inviting landing page. These protections keep the intent of "no owner details":

- the location data is stripped;
- the owner sees a warning and can hide the photo with one switch;
- every public link expires within 10 minutes.

To follow the brief to the letter, set `photoMembersOnly` to true by default. That's a one-line change in `convex/photos.ts` and `convex/tools.ts`.

## Alternatives considered

- **Convex file storage.** Simpler: no extra service and no signing code. But `getUrl` links don't expire, so anyone holding one sees the photo forever, and limits can only be checked after the upload. Members-only photos would need a custom HTTP action anyway.
- **Signed links in a reactive query.** Convex caches query results, and an open page would keep showing a link after it expired. The redirect route signs a fresh link for every image load.
- **Presigned POST policies** enforce a size range rather than an exact size. Signing `content-length` into a PUT gives the same protection, and every S3-compatible server supports it.
- **Official MinIO images.** MinIO stopped publishing Docker images in October 2025 and archived the project in 2026. Compose uses Chainguard's build from source, pinned by digest.

## Consequences

- **One more container, and its key is not least-privilege.** Convex signs with MinIO's root key. In production this is an IAM user or role allowed only `GetObject`, `PutObject` and `DeleteObject` on the photos bucket.
- **Orphans are possible.** An upload that is never finished leaves an object behind. In production, a lifecycle rule that removes untagged objects after a day (or an `uploads/` prefix copied on finish) cleans them up.
- **Each image load costs a Convex action call.** Browsers cache the redirect for 60 seconds and the image for 5 minutes. With heavy traffic, a CDN with signed cookies (CloudFront) would replace the redirect.
- **The browser decides the final bytes.** A modified client could skip EXIF stripping for its own photo. The bucket still enforces type, size and key. Stripping on the server would need an image-processing step, such as a Lambda on upload.
