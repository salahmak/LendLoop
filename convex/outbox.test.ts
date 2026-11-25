import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, today } from "./lib/dates";
import { LEASE_MS, MAX_DELIVERY_ATTEMPTS, UNREACHABLE_RETRY_MS } from "./lib/delivery";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";
import { claims, errorCode, newTest } from "./testing.helpers";

const WEBHOOK = "http://n8n.test/webhook/lendloop-events";
const SECRET = "convex-to-n8n-test-secret";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("ADMIN_EMAILS", "priya@example.com");
  vi.stubEnv("N8N_WEBHOOK_URL", WEBHOOK);
  vi.stubEnv("CONVEX_TO_N8N_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Stubs the n8n webhook; returns the captured requests. */
function stubN8n(status = 202) {
  const calls: { headers: Headers; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      calls.push({ headers: new Headers(init.headers), body: init.body as string });
      return new Response(null, { status });
    }),
  );
  return calls;
}

async function setup() {
  const t = newTest();
  const sam = t.withIdentity(claims("sam"));
  const ana = t.withIdentity(claims("ana"));
  const priya = t.withIdentity(claims("priya"));
  const samId = (await sam.mutation(api.users.syncMe, {})).userId;
  const anaId = (await ana.mutation(api.users.syncMe, {})).userId;
  await priya.mutation(api.users.syncMe, {});
  const toolId = await sam.mutation(api.tools.createTool, {
    name: "Drill",
    category: "power_tools",
    condition: "Good",
    description: "Two batteries.",
  });
  const request = () =>
    ana.mutation(api.loans.requestLoan, {
      toolId,
      start: addDays(today(), 1),
      end: addDays(today(), 2),
      note: "Secret handover note",
    });
  const deliveries = () => t.run((ctx) => ctx.db.query("deliveries").collect());
  const delivery = async (id: Id<"deliveries">) => (await t.run((ctx) => ctx.db.get(id)))!;
  const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, sam, ana, priya, samId, anaId, toolId, request, deliveries, delivery, drain };
}

describe("recordEvent and the outbox (R17, F1)", () => {
  test("requesting a loan creates one event and one pending delivery to the lender", async () => {
    const { t, request, deliveries, samId } = await setup();
    await request();
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.filter((e) => e.type === "loan_requested")).toHaveLength(1);
    expect(await deliveries()).toEqual([
      expect.objectContaining({
        recipientId: samId,
        status: "pending",
        attempt: 1,
        channel: "email",
      }),
    ]);
  });

  test("audit-only events create no deliveries", async () => {
    const { priya, anaId, deliveries } = await setup();
    await priya.mutation(api.admin.setTrustedLender, { userId: anaId, trusted: true });
    expect(await deliveries()).toEqual([]);
  });

  test("a mutation that throws after recording leaves no event or delivery", async () => {
    const { t, sam, request, deliveries } = await setup();
    const loanId = await request();
    // An overlapping approved loan makes approve throw after it recorded its event.
    await t.run(async (ctx) => {
      const l = (await ctx.db.get(loanId))!;
      await ctx.db.insert("loans", {
        neighborhoodId: l.neighborhoodId,
        toolId: l.toolId,
        lenderId: l.lenderId,
        borrowerId: l.borrowerId,
        start: l.start,
        end: l.end,
        status: "approved",
        updatedAt: 0,
      });
    });
    expect(await errorCode(sam.mutation(api.loans.approve, { loanId }))).toBe("CONFLICT");
    expect(await deliveries()).toHaveLength(1);
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.some((e) => e.type === "loan_approved")).toBe(false);
  });
});

describe("the relay (R18, R19, R20)", () => {
  test("posts a signed R20 payload and marks the delivery dispatched", async () => {
    const { request, deliveries, delivery, drain } = await setup();
    const calls = stubN8n();
    await request();
    await drain();

    expect(calls).toHaveLength(1);
    const [{ headers, body }] = calls;
    const payload = JSON.parse(body);
    expect(Object.keys(payload).sort()).toEqual(
      ["attempt", "deliveryId", "event", "loan", "recipient", "tool"].sort(),
    );
    expect(payload).toMatchObject({
      attempt: 1,
      event: { type: "loan_requested" },
      recipient: { firstName: "Sam", channel: "email", email: "sam@example.com" },
      tool: { name: "Drill" },
      loan: { status: "requested", counterpartFirstName: "Ana" },
    });
    expect(body).not.toContain("Secret handover note");

    const timestamp = headers.get(TIMESTAMP_HEADER)!;
    expect(headers.get(SIGNATURE_HEADER)).toBe(
      await sign(SECRET, { timestamp, method: "POST", path: "/webhook/lendloop-events", body }),
    );
    const [d] = await deliveries();
    expect(await delivery(d._id)).toMatchObject({ status: "dispatched" });
  });

  test("uses the recipient's channel at send time, without an email for Discord", async () => {
    const { t, samId, request, drain } = await setup();
    const calls = stubN8n();
    await request();
    await t.run((ctx) =>
      ctx.db.insert("notificationSettings", {
        userId: samId,
        channel: "discord",
        discordUrl: { v: 1, iv: "unused", ct: "unused" },
        updatedAt: 0,
      }),
    );
    await drain();
    expect(JSON.parse(calls[0].body).recipient).toEqual({ firstName: "Sam", channel: "discord" });
  });

  test("AE8: a failing transport retries with backoff, then ends failed", async () => {
    const { request, deliveries, drain } = await setup();
    const calls = stubN8n(500);
    await request();
    await drain();
    expect(calls.length).toBeGreaterThan(1);
    expect(await deliveries()).toEqual([
      expect.objectContaining({ status: "failed", errorCode: "CHANNEL_UNREACHABLE" }),
    ]);
  });

  test("a result written back before onComplete is never overwritten", async () => {
    const { t, request, deliveries } = await setup();
    stubN8n();
    await request();
    const [d] = await deliveries();
    await t.mutation(internal.outbox.recordResult, {
      deliveryId: d._id,
      attempt: 1,
      delivered: true,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await deliveries())[0].status).toBe("sent");
  });

  test("a result for a superseded attempt changes nothing", async () => {
    const { t, request, deliveries } = await setup();
    stubN8n();
    await request();
    const [d] = await deliveries();
    await t.run((ctx) => ctx.db.patch(d._id, { attempt: 2 }));
    expect(
      await t.mutation(internal.outbox.recordResult, {
        deliveryId: d._id,
        attempt: 1,
        delivered: false,
        errorCode: "CHANNEL_REJECTED",
      }),
    ).toBe("superseded");
    expect((await deliveries())[0].status).toBe("pending");
  });
});

describe("results from n8n (KTD9, KTD11)", () => {
  test("a refusal is stored as failed with its code, and URLs are removed from the message", async () => {
    const { t, request, deliveries, drain } = await setup();
    stubN8n();
    await request();
    await drain();
    const [d] = await deliveries();
    const outcome = await t.mutation(internal.outbox.recordResult, {
      deliveryId: d._id,
      attempt: 1,
      delivered: false,
      errorCode: "CHANNEL_REJECTED",
      message: "POST https://discord.com/api/webhooks/1/secret-token answered 404",
    });
    expect(outcome).toBe("updated");
    const [after] = await deliveries();
    expect(after).toMatchObject({ status: "failed", errorCode: "CHANNEL_REJECTED" });
    expect(after.errorMessage).toBe("POST [link removed] answered 404");
  });

  test("a failure without a code is stored as UNKNOWN", async () => {
    const { t, request, deliveries, drain } = await setup();
    stubN8n();
    await request();
    await drain();
    const [d] = await deliveries();
    await t.mutation(internal.outbox.recordResult, {
      deliveryId: d._id,
      attempt: 1,
      delivered: false,
    });
    expect((await deliveries())[0]).toMatchObject({ status: "failed", errorCode: "UNKNOWN" });
  });

  test("an unreachable channel is tried again after a pause, then fails at the last attempt", async () => {
    const { t, request, deliveries, delivery, drain } = await setup();
    const calls = stubN8n();
    await request();
    await drain();
    const [d] = await deliveries();
    const unreachable = (attempt: number) =>
      t.mutation(internal.outbox.recordResult, {
        deliveryId: d._id,
        attempt,
        delivered: false,
        errorCode: "CHANNEL_UNREACHABLE",
      });

    expect(await unreachable(1)).toBe("retrying");
    expect(await delivery(d._id)).toMatchObject({ status: "pending", attempt: 2 });
    vi.advanceTimersByTime(UNREACHABLE_RETRY_MS - 1000);
    expect(calls).toHaveLength(1); // not re-sent before the pause is over
    await drain();
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].body).attempt).toBe(2);

    await t.run((ctx) => ctx.db.patch(d._id, { attempt: MAX_DELIVERY_ATTEMPTS }));
    expect(await unreachable(MAX_DELIVERY_ATTEMPTS)).toBe("updated");
    expect(await delivery(d._id)).toMatchObject({
      status: "failed",
      errorCode: "CHANNEL_UNREACHABLE",
    });
  });
});

describe("stale deliveries and admin retry (KTD7)", () => {
  test("a claimed delivery is not stale until its lease runs out", async () => {
    const { t, request, deliveries, drain } = await setup();
    const calls = stubN8n();
    await request();
    await drain();
    const [d] = await deliveries();
    // A late claim extends the deadline past dispatchedAt + LEASE_MS.
    await t.run((ctx) =>
      ctx.db.patch(d._id, { claimedAttempt: 1, leaseExpiresAt: Date.now() + 2 * LEASE_MS }),
    );
    vi.advanceTimersByTime(LEASE_MS + 1000);
    await t.mutation(internal.outbox.sweepStale, {});
    expect((await deliveries())[0]).toMatchObject({ status: "dispatched", attempt: 1 });

    vi.advanceTimersByTime(LEASE_MS);
    await t.mutation(internal.outbox.sweepStale, {});
    await drain();
    expect(calls).toHaveLength(2);
    expect((await deliveries())[0]).toMatchObject({ status: "dispatched", attempt: 2 });
  });

  test("a dispatched delivery never claimed is re-sent with attempt + 1", async () => {
    const { t, request, deliveries, drain } = await setup();
    const calls = stubN8n();
    await request();
    await drain();
    vi.advanceTimersByTime(LEASE_MS + 1000);
    await t.mutation(internal.outbox.sweepStale, {});
    await drain();
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1].body).attempt).toBe(2);
    expect((await deliveries())[0]).toMatchObject({ status: "dispatched", attempt: 2 });
  });

  test("a stale delivery at the last attempt fails with TIMEOUT", async () => {
    const { t, request, deliveries, drain } = await setup();
    stubN8n();
    await request();
    await drain();
    const [d] = await deliveries();
    await t.run((ctx) => ctx.db.patch(d._id, { attempt: MAX_DELIVERY_ATTEMPTS }));
    vi.advanceTimersByTime(LEASE_MS + 1000);
    await t.mutation(internal.outbox.sweepStale, {});
    expect((await deliveries())[0]).toMatchObject({ status: "failed", errorCode: "TIMEOUT" });
  });

  test("an admin retries a failed delivery; a member cannot", async () => {
    const { ana, priya, request, deliveries, drain } = await setup();
    stubN8n(500);
    await request();
    await drain();
    const [d] = await deliveries();
    expect(await errorCode(ana.mutation(api.outbox.retryDelivery, { deliveryId: d._id }))).toBe(
      "FORBIDDEN",
    );

    const calls = stubN8n(202);
    await priya.mutation(api.outbox.retryDelivery, { deliveryId: d._id });
    expect((await deliveries())[0]).toMatchObject({ status: "pending", attempt: 2 });
    await drain();
    expect(calls).toHaveLength(1);
    expect((await deliveries())[0]).toMatchObject({ status: "dispatched", attempt: 2 });
  });
});
