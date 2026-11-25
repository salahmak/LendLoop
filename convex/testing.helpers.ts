// Shared helpers for convex-test suites (two dots: never deployed).
import workpool from "@convex-dev/workpool/test";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";

export function newTest() {
  const t = convexTest(schema, modules);
  workpool.register(t, "deliveryPool");
  return t;
}

export type Claims = {
  subject: string;
  email?: string;
  emailVerified?: boolean;
  givenName?: string;
};

export function claims(name: string, overrides: Partial<Claims> = {}): Claims {
  return {
    subject: `user_${name}`,
    email: `${name}@example.com`,
    emailVerified: true,
    givenName: name[0].toUpperCase() + name.slice(1),
    ...overrides,
  };
}

/** The `appError` code a call rejects with, or undefined when it succeeds. */
export async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}

export const N8N_SECRET = "n8n-to-convex-test-secret";

/** Calls an /n8n/* route the way n8n does, signed (tests stub N8N_TO_CONVEX_SECRET). */
export async function callSigned(
  t: ReturnType<typeof newTest>,
  method: "GET" | "POST",
  path: string,
  data?: unknown,
  opts: { secret?: string; timestamp?: number; tamper?: boolean } = {},
) {
  const body = data === undefined ? "" : JSON.stringify(data);
  const timestamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = await sign(opts.secret ?? N8N_SECRET, { timestamp, method, path, body });
  const response = await t.fetch(path, {
    method,
    headers: { [SIGNATURE_HEADER]: signature, [TIMESTAMP_HEADER]: timestamp },
    body: method === "GET" ? undefined : opts.tamper ? body.replace("1", "2") : body,
  });
  return { status: response.status, json: await response.json() };
}
