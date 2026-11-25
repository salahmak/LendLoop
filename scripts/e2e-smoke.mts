/**
 * One command that proves the integration path against the running stack:
 * a Convex mutation writes an event, the outbox relays it to n8n, n8n claims
 * it, emails it through Mailpit, and reports back, so the delivery is `sent`.
 *
 *   npm run e2e:smoke
 *
 * Needs `docker compose up` and .env.local (the Convex URL and admin key that
 * `npx convex run` uses). Sends to Lee, a seeded member who never signs in.
 */
import { execFileSync } from "node:child_process";

const RECIPIENT = process.env.SMOKE_EMAIL ?? "lee@seed.lendloop.invalid";
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const SUBJECT = "Test notification from LendLoop";
const TIMEOUT_MS = 60_000;

function convexRun(fn: string, args: object): unknown {
  const out = execFileSync("node_modules/.bin/convex", ["run", fn, JSON.stringify(args)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out);
}

async function waitFor<T>(what: string, check: () => Promise<T | undefined> | T | undefined) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== undefined) return result;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out after ${TIMEOUT_MS / 1000}s waiting for ${what}`);
}

type MailpitMessage = { ID: string; Subject: string; Created: string; To: { Address: string }[] };

async function findEmail(since: number) {
  const res = await fetch(`${MAILPIT}/api/v1/messages?limit=50`);
  if (!res.ok) throw new Error(`Mailpit answered ${res.status}`);
  const { messages } = (await res.json()) as { messages: MailpitMessage[] };
  return messages.find(
    (m) =>
      m.Subject === SUBJECT &&
      Date.parse(m.Created) >= since &&
      m.To.some((to) => to.Address === RECIPIENT),
  );
}

type Delivery = { status: string; channel: string; errorCode?: string };

async function main() {
  const started = Date.now() - 1000; // Mailpit timestamps have second precision
  const step = (text: string) => console.log(`- ${text}`);

  const eventId = convexRun("smoke:sendTestNotification", { email: RECIPIENT }) as string;
  step(`event ${eventId} written for ${RECIPIENT}`);

  const email = await waitFor("the email in Mailpit", () => findEmail(started));
  step(
    `Mailpit received "${email.Subject}" (${Math.round((Date.parse(email.Created) - started) / 1000)}s)`,
  );

  const delivery = await waitFor("the delivery to be marked sent", () => {
    const [d] = convexRun("smoke:deliveryStatus", { eventId }) as Delivery[];
    if (d?.status === "failed") throw new Error(`Delivery failed: ${d.errorCode}`);
    return d?.status === "sent" ? d : undefined;
  });
  step(`delivery is ${delivery.status} by ${delivery.channel}`);

  console.log("\ne2e smoke passed");
}

main().catch((error: unknown) => {
  console.error(`\ne2e smoke failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
