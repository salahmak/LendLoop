/**
 * Endpoints n8n calls (U7). Every request must carry a valid HMAC signature
 * from N8N_TO_CONVEX_SECRET over the raw body (KTD8). Each route only checks
 * the signature, parses JSON, and calls one internal function; the rules
 * live in convex/n8n.ts and convex/outbox.ts.
 */
import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { today } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";

const http = httpRouter();

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The raw body when the signature and timestamp check out, otherwise null. */
async function readSigned(request: Request): Promise<string | null> {
  const secret = process.env.N8N_TO_CONVEX_SECRET;
  if (!secret) return null;
  const body = await request.text();
  const valid = await verify(
    secret,
    {
      timestamp: request.headers.get(TIMESTAMP_HEADER) ?? "",
      method: request.method,
      path: new URL(request.url).pathname,
      body,
    },
    request.headers.get(SIGNATURE_HEADER) ?? "",
  );
  return valid ? body : null;
}

/**
 * `body` is typed `never` so it can be passed straight to an internal
 * function: its argument validator is the real check, and a rejection
 * becomes a 400.
 */
function signedRoute(
  method: "GET" | "POST",
  path: string,
  handler: (ctx: ActionCtx, body: never) => Promise<unknown>,
) {
  http.route({
    path,
    method,
    handler: httpAction(async (ctx, request) => {
      const raw = await readSigned(request);
      if (raw === null) return json({ error: "unauthorized" }, 401);
      try {
        const body = raw ? JSON.parse(raw) : {};
        return json(await handler(ctx, body as never));
      } catch (error) {
        // Malformed JSON or arguments the internal validators reject.
        console.error(`${method} ${path} failed`, error);
        return json({ error: "bad_request" }, 400);
      }
    }),
  });
}

signedRoute("POST", "/n8n/deliveries/claim", (ctx, body) =>
  ctx.runMutation(internal.n8n.claimDelivery, body),
);

// Wrapped in an object: n8n's HTTP node only parses JSON objects and arrays.
signedRoute("POST", "/n8n/deliveries/result", async (ctx, body) => ({
  outcome: await ctx.runMutation(internal.outbox.recordResult, body),
}));

signedRoute("GET", "/n8n/overdue-loans", (ctx) =>
  ctx.runQuery(internal.n8n.overdueLoans, { today: today() }),
);

signedRoute("POST", "/n8n/reminders/claim", (ctx, body: object) =>
  // The server's date wins over anything in the body.
  ctx.runMutation(internal.n8n.claimReminder, { ...body, today: today() } as never),
);

signedRoute("POST", "/n8n/failures", (ctx, body) =>
  ctx.runMutation(internal.n8n.recordFailure, body),
);

export default http;
