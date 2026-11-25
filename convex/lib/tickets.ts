/**
 * Single-use Discord tickets (KTD10). The HTTP action mints the random value
 * (actions have real randomness); the database only ever sees its hash.
 */
import { toHex } from "./hmac";

export const TICKET_TTL_MS = 2 * 60 * 1000;

/** 32 random bytes, hex. */
export function newTicket(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function ticketHash(ticket: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticket));
  return toHex(new Uint8Array(digest));
}
