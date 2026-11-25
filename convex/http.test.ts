import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, today } from "./lib/dates";
import { LEASE_MS } from "./lib/delivery";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";
import { claims, newTest } from "./testing.helpers";

const SECRET = "n8n-to-convex-test-secret";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("N8N_TO_CONVEX_SECRET", SECRET);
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

type T = ReturnType<typeof newTest>;

/** Calls an /n8n/* route the way n8n does, signed with the given secret. */
async function call(
  t: T,
  method: "GET" | "POST",
  path: string,
  data?: unknown,
  opts: { secret?: string; timestamp?: number; tamper?: boolean } = {},
) {
  const body = data === undefined ? "" : JSON.stringify(data);
  const timestamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = await sign(opts.secret ?? SECRET, { timestamp, method, path, body });
  const response = await t.fetch(path, {
    method,
    headers: { [SIGNATURE_HEADER]: signature, [TIMESTAMP_HEADER]: timestamp },
    body: method === "GET" ? undefined : opts.tamper ? body.replace("1", "2") : body,
  });
  return { status: response.status, json: await response.json() };
}

/** Sam lends a drill; Ana asks for it, which creates one delivery to Sam. */
async function setup() {
  const t = newTest();
  const sam = t.withIdentity(claims("sam"));
  const ana = t.withIdentity(claims("ana"));
  await sam.mutation(api.users.syncMe, {});
  await ana.mutation(api.users.syncMe, {});
  const toolId = await sam.mutation(api.tools.createTool, {
    name: "Drill",
    category: "power_tools",
    condition: "Good",
    description: "Two batteries.",
  });
  const loanId = await ana.mutation(api.loans.requestLoan, {
    toolId,
    start: addDays(today(), 1),
    end: addDays(today(), 2),
  });
  const [delivery] = await t.run((ctx) => ctx.db.query("deliveries").collect());
  return { t, sam, loanId, deliveryId: delivery._id };
}

/** Turns the loan into one picked up and two days late. */
async function makeOverdue(t: T, loanId: Id<"loans">) {
  await t.run((ctx) =>
    ctx.db.patch(loanId, {
      status: "picked_up",
      start: addDays(today(), -5),
      end: addDays(today(), -2),
    }),
  );
}

describe("signature checks (AE5, KTD8)", () => {
  test("a valid signature with a fresh timestamp is accepted", async () => {
    const { t } = await setup();
    expect((await call(t, "GET", "/n8n/overdue-loans")).status).toBe(200);
  });

  test("a tampered body, wrong secret or stale timestamp gets 401", async () => {
    const { t, deliveryId } = await setup();
    const claim = { deliveryId, attempt: 1 };
    const path = "/n8n/deliveries/claim";
    expect((await call(t, "POST", path, claim, { tamper: true })).status).toBe(401);
    expect((await call(t, "POST", path, claim, { secret: "wrong" })).status).toBe(401);
    const old = Math.floor(Date.now() / 1000) - 301;
    expect((await call(t, "POST", path, claim, { timestamp: old })).status).toBe(401);
    // None of the refused calls claimed anything.
    expect((await call(t, "POST", path, claim)).json.granted).toBe(true);
  });

  test("an unsigned request gets 401", async () => {
    const { t } = await setup();
    expect((await t.fetch("/n8n/overdue-loans")).status).toBe(401);
  });

  test("a signed request with bad arguments gets 400", async () => {
    const { t } = await setup();
    const res = await call(t, "POST", "/n8n/deliveries/claim", { deliveryId: "nope", attempt: 1 });
    expect(res.status).toBe(400);
  });
});

describe("delivery claims and results (KTD9)", () => {
  test("a claim is granted once and returns the adapter input", async () => {
    const { t, deliveryId } = await setup();
    const first = await call(t, "POST", "/n8n/deliveries/claim", { deliveryId, attempt: 1 });
    expect(first.json).toMatchObject({
      granted: true,
      input: {
        deliveryId,
        attempt: 1,
        template: "loan_requested",
        recipient: { firstName: "Sam" },
        destination: { email: "sam@example.com" },
        data: { toolName: "Drill", status: "requested", counterpartFirstName: "Ana" },
      },
    });
    const again = await call(t, "POST", "/n8n/deliveries/claim", { deliveryId, attempt: 1 });
    expect(again.json).toEqual({ granted: false, reason: "already_claimed" });

    vi.advanceTimersByTime(LEASE_MS + 1000);
    const afterLease = await call(t, "POST", "/n8n/deliveries/claim", { deliveryId, attempt: 1 });
    expect(afterLease.json).toEqual({ granted: false, reason: "already_claimed" });
  });

  test("a claim for a stale attempt is refused", async () => {
    const { t, deliveryId } = await setup();
    await t.run((ctx) => ctx.db.patch(deliveryId, { attempt: 2 }));
    const res = await call(t, "POST", "/n8n/deliveries/claim", { deliveryId, attempt: 1 });
    expect(res.json).toEqual({ granted: false, reason: "stale_attempt" });
  });

  test("a result sets sent once; a superseded result changes nothing", async () => {
    const { t, deliveryId } = await setup();
    const result = { deliveryId, attempt: 1, delivered: true };
    const path = "/n8n/deliveries/result";
    expect((await call(t, "POST", path, result)).json).toEqual({ outcome: "updated" });
    expect((await call(t, "POST", path, result)).json).toEqual({ outcome: "unchanged" });
    const late = { deliveryId, attempt: 0, delivered: false, errorCode: "CHANNEL_REJECTED" };
    expect((await call(t, "POST", path, late)).json).toEqual({ outcome: "superseded" });
    expect((await t.run((ctx) => ctx.db.get(deliveryId)))!.status).toBe("sent");
  });
});

describe("overdue reminders (AE6, R27)", () => {
  test("the overdue list holds only picked-up loans past their end date", async () => {
    const { t, loanId } = await setup();
    expect((await call(t, "GET", "/n8n/overdue-loans")).json).toEqual([]);
    await makeOverdue(t, loanId);
    expect((await call(t, "GET", "/n8n/overdue-loans")).json).toEqual([{ loanId, date: today() }]);
  });

  test("a reminder claim creates one reminder, event and delivery; a repeat is refused", async () => {
    const { t, loanId } = await setup();
    await makeOverdue(t, loanId);
    const claim = { loanId, date: today() };
    const first = await call(t, "POST", "/n8n/reminders/claim", claim);
    expect(first.json).toMatchObject({
      granted: true,
      input: { template: "overdue_reminder", destination: { email: "ana@example.com" } },
    });
    const again = await call(t, "POST", "/n8n/reminders/claim", claim);
    expect(again.json).toEqual({ granted: false, reason: "already_claimed" });

    const counts = await t.run(async (ctx) => ({
      reminders: (await ctx.db.query("reminders").collect()).length,
      events: (await ctx.db.query("events").collect()).filter((e) => e.type === "overdue_reminder")
        .length,
    }));
    expect(counts).toEqual({ reminders: 1, events: 1 });
  });

  test("a returned loan or another day's date gets no reminder", async () => {
    const { t, loanId } = await setup();
    await makeOverdue(t, loanId);
    const tomorrow = { loanId, date: addDays(today(), 1) };
    expect((await call(t, "POST", "/n8n/reminders/claim", tomorrow)).json.reason).toBe(
      "wrong_date",
    );
    await t.run((ctx) => ctx.db.patch(loanId, { status: "returned" }));
    const res = await call(t, "POST", "/n8n/reminders/claim", { loanId, date: today() });
    expect(res.json).toEqual({ granted: false, reason: "not_overdue" });
  });
});

describe("workflow failure reports (KTD11)", () => {
  test("URLs are stripped and each execution is stored once", async () => {
    const { t } = await setup();
    const report = {
      workflowName: "adapter-discord",
      executionId: "42",
      code: "WORKFLOW_FAILED",
      message: "POST https://discord.com/api/webhooks/1/secret failed",
    };
    expect((await call(t, "POST", "/n8n/failures", report)).json).toEqual({ stored: true });
    expect((await call(t, "POST", "/n8n/failures", report)).json).toEqual({ stored: false });
    const [failure] = await t.run((ctx) => ctx.db.query("workflowFailures").collect());
    expect(failure.message).toBe("POST [link removed] failed");
  });
});
