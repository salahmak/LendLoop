/**
 * The outbound port for notifications. Convex hands a payload to a transport
 * and knows nothing about channels; n8n owns routing to email or Discord
 * (R21). The only implementation posts a signed request to n8n.
 */
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./hmac";
import type { OutboundPayload } from "./payload";

export interface NotificationTransport {
  /** Resolves when the receiver accepted the payload; throws otherwise. */
  send(payload: OutboundPayload): Promise<void>;
}

const TIMEOUT_MS = 10_000;

export function n8nTransport(): NotificationTransport {
  const url = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.CONVEX_TO_N8N_SECRET;
  if (!url || !secret) throw new Error("N8N_WEBHOOK_URL and CONVEX_TO_N8N_SECRET must be set");

  return {
    async send(payload) {
      const body = JSON.stringify(payload);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = await sign(secret, {
        timestamp,
        method: "POST",
        path: new URL(url).pathname,
        body,
      });
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [SIGNATURE_HEADER]: signature,
          [TIMESTAMP_HEADER]: timestamp,
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`n8n answered ${response.status}`);
    },
  };
}
