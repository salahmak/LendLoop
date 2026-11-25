import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open, seal } from "./envelope";

const KEY = btoa("k".repeat(32));
const WEBHOOK = "https://discord.com/api/webhooks/1/secret-token";

beforeEach(() => vi.stubEnv("DISCORD_URL_KEY", KEY));
afterEach(() => vi.unstubAllEnvs());

test("an envelope opens with the right key and context, and hides the plaintext", async () => {
  const envelope = await seal(WEBHOOK, "user_1");
  expect(envelope.v).toBe(1);
  expect(JSON.stringify(envelope)).not.toContain("secret-token");
  expect(await open(envelope, "user_1")).toBe(WEBHOOK);
});

test("two seals of the same URL differ (fresh IV)", async () => {
  expect((await seal(WEBHOOK, "user_1")).ct).not.toBe((await seal(WEBHOOK, "user_1")).ct);
});

test("a wrong key, wrong context, tampered ciphertext or unknown version fails", async () => {
  const envelope = await seal(WEBHOOK, "user_1");
  await expect(open(envelope, "user_2")).rejects.toThrow();

  const tampered = atob(envelope.ct);
  const flipped = String.fromCharCode(tampered.charCodeAt(0) ^ 1) + tampered.slice(1);
  await expect(open({ ...envelope, ct: btoa(flipped) }, "user_1")).rejects.toThrow();
  await expect(open({ ...envelope, v: 2 }, "user_1")).rejects.toThrow(/version/);

  vi.stubEnv("DISCORD_URL_KEY", btoa("w".repeat(32)));
  await expect(open(envelope, "user_1")).rejects.toThrow();
});

test("a key of the wrong length is refused", async () => {
  vi.stubEnv("DISCORD_URL_KEY", btoa("short"));
  await expect(seal(WEBHOOK, "user_1")).rejects.toThrow(/32 bytes/);
});
