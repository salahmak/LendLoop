/**
 * Encryption at rest for Discord webhook URLs (KTD10): AES-256-GCM with
 * DISCORD_URL_KEY, stored as a versioned envelope `{ v, iv, ct }`. The
 * `context` (the owner's user ID) is bound in as additional data, so an
 * envelope copied onto another member's row fails to decrypt.
 */
import type { Infer } from "convex/values";
import type { vEnvelope } from "../schema";

export type Envelope = Infer<typeof vEnvelope>;

const VERSION = 1;
const encoder = new TextEncoder();

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function importKey(usage: "encrypt" | "decrypt") {
  const raw = fromBase64(process.env.DISCORD_URL_KEY ?? "");
  if (raw.length !== 32) throw new Error("DISCORD_URL_KEY must be 32 bytes, base64-encoded");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [usage]);
}

export async function seal(plaintext: string, context: string): Promise<Envelope> {
  // GCM needs a unique IV per key; 96 random bits per message.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
    await importKey("encrypt"),
    encoder.encode(plaintext),
  );
  return { v: VERSION, iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

/** Throws on a wrong key, a wrong context, or any tampering. */
export async function open(envelope: Envelope, context: string): Promise<string> {
  if (envelope.v !== VERSION) throw new Error(`Unknown envelope version ${envelope.v}`);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(envelope.iv), additionalData: encoder.encode(context) },
    await importKey("decrypt"),
    fromBase64(envelope.ct),
  );
  return new TextDecoder().decode(plain);
}
