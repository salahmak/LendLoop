/**
 * Renders the demo tools' illustrations (docker/seed-photos/*.svg) to the
 * JPEGs that convex-init uploads, in the two sizes the browser makes for a
 * real photo (components/PhotoEditor.tsx). Run after editing an SVG:
 *   node scripts/render-seed-photos.mts
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const dir = join(import.meta.dirname, "..", "docker", "seed-photos");

const sizes = [
  { suffix: "", width: 1600, height: 1200 },
  { suffix: "-thumb", width: 600, height: 450 },
];

for (const file of readdirSync(dir).filter((f) => f.endsWith(".svg"))) {
  for (const { suffix, width, height } of sizes) {
    const out = join(dir, file.replace(/\.svg$/, `${suffix}.jpg`));
    const info = await sharp(join(dir, file), { density: 144 })
      .resize(width, height)
      .jpeg({ quality: 85, mozjpeg: true })
      .toFile(out);
    console.log(`${out} ${Math.round(info.size / 1024)} KB`);
  }
}
