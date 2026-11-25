import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { claims, errorCode, newTest } from "./testing.helpers";

const WEBHOOK = "https://discord.com/api/webhooks/123/secret-token";

beforeEach(() => {
  vi.useFakeTimers();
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

async function setup() {
  const t = newTest();
  const ana = t.withIdentity(claims("ana"));
  await ana.mutation(api.users.syncMe, {});
  const stored = () => t.run((ctx) => ctx.db.query("notificationSettings").collect());
  return { t, ana, stored };
}

describe("notification settings (R22, R23)", () => {
  test("a new member gets email and no Discord", async () => {
    const { ana } = await setup();
    expect(await ana.query(api.settings.getSettings, {})).toEqual({
      channel: "email",
      discordConfigured: false,
      email: "ana@example.com",
    });
  });

  test("a valid webhook is stored encrypted, switches to Discord, and is never returned", async () => {
    const { ana, stored } = await setup();
    await ana.mutation(api.settings.saveDiscordUrl, { url: WEBHOOK });
    const settings = await ana.query(api.settings.getSettings, {});
    expect(settings).toMatchObject({ channel: "discord", discordConfigured: true });
    expect(JSON.stringify(settings)).not.toContain("discord.com");
    expect(JSON.stringify(await stored())).not.toContain("secret-token");
  });

  test("AE7: non-webhook URLs are refused with INVALID_INPUT", async () => {
    const { ana, stored } = await setup();
    for (const url of [
      "http://convex-backend:3211/x",
      "https://evil.com/api/webhooks/1/a",
      `${WEBHOOK}/extra`,
    ]) {
      expect(await errorCode(ana.mutation(api.settings.saveDiscordUrl, { url }))).toBe(
        "INVALID_INPUT",
      );
    }
    expect(await stored()).toEqual([]);
  });

  test("Discord needs a stored webhook; removing it switches back to email", async () => {
    const { ana } = await setup();
    expect(await errorCode(ana.mutation(api.settings.setChannel, { channel: "discord" }))).toBe(
      "CONFLICT",
    );
    await ana.mutation(api.settings.saveDiscordUrl, { url: WEBHOOK });
    await ana.mutation(api.settings.setChannel, { channel: "email" });
    await ana.mutation(api.settings.setChannel, { channel: "discord" });
    await ana.mutation(api.settings.clearDiscordUrl, {});
    expect(await ana.query(api.settings.getSettings, {})).toMatchObject({
      channel: "email",
      discordConfigured: false,
    });
  });
});

describe("test notification", () => {
  test("creates one delivery to the caller; another waits until it has an outcome", async () => {
    const { t, ana } = await setup();
    expect(await ana.query(api.settings.latestTest, {})).toBeNull();
    await ana.mutation(api.settings.sendTestNotification, {});

    const deliveries = await t.run((ctx) => ctx.db.query("deliveries").collect());
    const me = await ana.query(api.users.me, {});
    expect(deliveries).toEqual([expect.objectContaining({ recipientId: me!.userId, attempt: 1 })]);
    expect(await ana.query(api.settings.latestTest, {})).toMatchObject({
      status: "pending",
      channel: "email",
    });
    expect(await errorCode(ana.mutation(api.settings.sendTestNotification, {}))).toBe("CONFLICT");

    await t.run((ctx) => ctx.db.patch(deliveries[0]._id, { status: "sent" }));
    await ana.mutation(api.settings.sendTestNotification, {});
  });
});
