/**
 * Creates .env from .env.example and fills every blank secret with a fresh
 * random value. Safe to re-run: existing non-empty values are never replaced.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const SECRETS: Record<string, () => string> = {
  CONVEX_INSTANCE_SECRET: () => randomBytes(32).toString("hex"),
  CONVEX_TO_N8N_SECRET: () => randomBytes(32).toString("hex"),
  N8N_TO_CONVEX_SECRET: () => randomBytes(32).toString("hex"),
  DISCORD_URL_KEY: () => randomBytes(32).toString("base64"),
  N8N_ENCRYPTION_KEY: () => randomBytes(24).toString("hex"),
  S3_ACCESS_KEY_ID: () => `lendloop-${randomBytes(6).toString("hex")}`,
  S3_SECRET_ACCESS_KEY: () => randomBytes(24).toString("hex"),
};

const source = existsSync(".env") ? ".env" : ".env.example";
const lines = readFileSync(source, "utf8").split("\n");
const filled: string[] = [];

const out = lines.map((line) => {
  const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (!match) return line;
  const [, key, value] = match;
  const make = SECRETS[key];
  if (make && value.trim() === "") {
    filled.push(key);
    return `${key}=${make()}`;
  }
  return line;
});

// An .env from an older checkout may lack secrets added since: append them.
const appended: string[] = [];
for (const [key, make] of Object.entries(SECRETS)) {
  if (!out.some((line) => line.startsWith(`${key}=`))) {
    filled.push(key);
    appended.push(`${key}=${make()}`);
  }
}
const text = out.join("\n");
writeFileSync(
  ".env",
  appended.length ? `${text.replace(/\n*$/, "\n")}${appended.join("\n")}\n` : text,
  { mode: 0o600 },
);
console.log(
  filled.length
    ? `Wrote .env with new values for: ${filled.join(", ")}`
    : ".env already has every secret; nothing changed.",
);
const missing = ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY", "CLERK_JWT_ISSUER_DOMAIN"].filter(
  (key) => !out.some((line) => line.startsWith(`${key}=`) && line.length > key.length + 1),
);
if (missing.length) {
  console.log(`Still needed from your Clerk dashboard: ${missing.join(", ")} (see README).`);
}
