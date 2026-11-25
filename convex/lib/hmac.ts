/**
 * Request signing shared with n8n (KTD8): HMAC-SHA256 over
 * `${timestamp}.${METHOD}.${path}.${rawBody}`, sent as
 * `X-LendLoop-Signature: v1=<hex>` with `X-LendLoop-Timestamp` in Unix seconds.
 */

export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
/** Requests older or newer than this are refused. */
export const SIGNATURE_WINDOW_SECONDS = 5 * 60;

export type SignedParts = { timestamp: string; method: string; path: string; body: string };

const encoder = new TextEncoder();

function signingString({ timestamp, method, path, body }: SignedParts): string {
  return `${timestamp}.${method.toUpperCase()}.${path}.${body}`;
}

function importKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

export const toHex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The `v1=<hex>` signature header value. */
export async function sign(secret: string, parts: SignedParts): Promise<string> {
  const key = await importKey(secret, "sign");
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(signingString(parts)));
  return `v1=${toHex(new Uint8Array(mac))}`;
}

/**
 * True when `signature` is a valid `v1=<hex>` HMAC of the parts and the
 * timestamp is within the window. `crypto.subtle.verify` compares in constant time.
 */
export async function verify(
  secret: string,
  parts: SignedParts,
  signature: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const ts = Number(parts.timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > SIGNATURE_WINDOW_SECONDS) return false;
  const hex = /^v1=([0-9a-f]{64})$/.exec(signature)?.[1];
  if (!hex) return false;
  const mac = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  const key = await importKey(secret, "verify");
  return crypto.subtle.verify("HMAC", key, mac, encoder.encode(signingString(parts)));
}
