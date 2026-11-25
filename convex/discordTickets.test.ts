import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { addDays, today } from "./lib/dates";
import { TICKET_TTL_MS } from "./lib/tickets";
import { callSigned, claims, N8N_SECRET, newTest } from "./testing.helpers";

const WEBHOOK = "https://discord.com/api/webhooks/123/secret-token";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("N8N_TO_CONVEX_SECRET", N8N_SECRET);
  vi.stubEnv("DISCORD_URL_KEY", btoa("k".repeat(32)));
  vi.stubEnv("N8N_WEBHOOK_URL", "http://n8n.test/webhook/lendloop-events");
  vi.stubEnv("CONVEX_TO_N8N_SECRET", "unused");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 202 })),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Sam uses Discord; Ana asks to borrow his drill, which creates a delivery to Sam. */
async function setup() {
  const t = newTest();
  const sam = t.withIdentity(claims("sam"));
  const ana = t.withIdentity(claims("ana"));
  await sam.mutation(api.users.syncMe, {});
  await ana.mutation(api.users.syncMe, {});
  await sam.mutation(api.settings.saveDiscordUrl, { url: WEBHOOK });
  const toolId = await sam.mutation(api.tools.createTool, {
    name: "Drill",
    category: "power_tools",
    condition: "Good",
    description: "Two batteries.",
  });
  await ana.mutation(api.loans.requestLoan, {
    toolId,
    start: addDays(today(), 1),
    end: addDays(today(), 2),
  });
  const [delivery] = await t.run((ctx) => ctx.db.query("deliveries").collect());
  const claim = () =>
    callSigned(t, "POST", "/n8n/deliveries/claim", { deliveryId: delivery._id, attempt: 1 });
  const redeem = (ticket: string) => callSigned(t, "POST", "/n8n/discord/redeem", { ticket });
  return { t, delivery, claim, redeem };
}

describe("Discord tickets (KTD10)", () => {
  test("a granted claim returns a ticket and no URL", async () => {
    const { claim } = await setup();
    const res = await claim();
    expect(res.json.granted).toBe(true);
    expect(res.json.input.destination).toEqual({ ticket: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(JSON.stringify(res.json)).not.toContain("discord.com");
  });

  test("a refused claim mints no ticket", async () => {
    const { t, claim } = await setup();
    await claim();
    expect((await claim()).json.granted).toBe(false);
    expect(await t.run((ctx) => ctx.db.query("discordTickets").collect())).toHaveLength(1);
  });

  test("the database holds only the ticket's hash", async () => {
    const { t, claim } = await setup();
    const { ticket } = (await claim()).json.input.destination;
    const rows = await t.run((ctx) => ctx.db.query("discordTickets").collect());
    expect(JSON.stringify(rows)).not.toContain(ticket);
  });

  test("AE10: a ticket redeems once for the URL; a second redeem gets 404", async () => {
    const { claim, redeem } = await setup();
    const { ticket } = (await claim()).json.input.destination;
    expect(await redeem(ticket)).toEqual({ status: 200, json: { url: WEBHOOK } });
    expect(await redeem(ticket)).toEqual({ status: 404, json: { error: "not_found" } });
  });

  test("an expired or unknown ticket gets 404", async () => {
    const { claim, redeem } = await setup();
    const { ticket } = (await claim()).json.input.destination;
    vi.advanceTimersByTime(TICKET_TTL_MS + 1000);
    expect((await redeem(ticket)).status).toBe(404);
    expect((await redeem("f".repeat(64))).status).toBe(404);
  });

  test("the stale sweep deletes expired tickets", async () => {
    const { t, claim } = await setup();
    await claim();
    vi.advanceTimersByTime(TICKET_TTL_MS + 1000);
    await t.mutation(internal.outbox.sweepStale, {});
    expect(await t.run((ctx) => ctx.db.query("discordTickets").collect())).toEqual([]);
  });

  test("a ticket for a superseded attempt gets 404", async () => {
    const { t, delivery, claim, redeem } = await setup();
    const { ticket } = (await claim()).json.input.destination;
    await t.run((ctx) => ctx.db.patch(delivery._id, { attempt: 2 }));
    expect((await redeem(ticket)).status).toBe(404);
  });

  test("an unsigned redeem gets 401", async () => {
    const { t, claim } = await setup();
    const { ticket } = (await claim()).json.input.destination;
    const res = await t.fetch("/n8n/discord/redeem", {
      method: "POST",
      body: JSON.stringify({ ticket }),
    });
    expect(res.status).toBe(401);
  });
});
