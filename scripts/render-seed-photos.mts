/**
 * Renders the demo tools' illustrations (docker/seed-photos/*.svg) to the
 * JPEGs that convex-init uploads. Run after editing an SVG:
 *   node scripts/render-seed-photos.mts
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const dir = join(import.meta.dirname, "..", "docker", "seed-photos");

for (const file of readdirSync(dir).filter((f) => f.endsWith(".svg"))) {
  const out = join(dir, file.replace(/\.svg$/, ".jpg"));
  const info = await sharp(join(dir, file), { density: 144 })
    .resize(1600, 1200)
    .jpeg({ quality: 85, mozjpeg: true })
    .toFile(out);
  console.log(`${out} ${Math.round(info.size / 1024)} KB`);
}
