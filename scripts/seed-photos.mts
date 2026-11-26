/**
 * Uploads the demo tools' illustrations (docker/seed-photos/*.jpg, each with
 * its -thumb.jpg) to the photo bucket under seed/, the photos `seed:linkPhotos`
 * then links.
 * convex-init runs it with tsx; uploading again overwrites the same objects.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { objectUrl, presign, s3Config } from "../convex/lib/s3";

const dir = join(import.meta.dirname, "..", "docker", "seed-photos");
const s3 = s3Config();

for (const file of readdirSync(dir).filter((f) => f.endsWith(".jpg"))) {
  const headers = { "content-type": "image/jpeg" };
  const url = await presign({
    method: "PUT",
    url: objectUrl(s3.endpoint, s3.bucket, `seed/${file}`),
    accessKeyId: s3.accessKeyId,
    secretAccessKey: s3.secretAccessKey,
    expiresIn: 60,
    now: Date.now(),
    headers,
  });
  const res = await fetch(url, { method: "PUT", headers, body: readFileSync(join(dir, file)) });
  if (!res.ok) throw new Error(`uploading ${file} failed with ${res.status}`);
}
console.log("seed photos uploaded");
