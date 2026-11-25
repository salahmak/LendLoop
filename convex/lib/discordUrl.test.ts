import { describe, expect, test } from "vitest";
import { discordUrlProblem, isDiscordWebhookUrl } from "./discordUrl";

describe("Discord webhook URLs (AE7)", () => {
  test.each([
    "https://discord.com/api/webhooks/123456789012345678/AbC-def_123",
    "https://discordapp.com/api/webhooks/1/token",
    "  https://discord.com/api/webhooks/1/token  ",
  ])("accepts %s", (url) => expect(isDiscordWebhookUrl(url)).toBe(true));

  test.each([
    "http://convex-backend:3211/x",
    "https://evil.com/api/webhooks/1/a",
    "https://discord.com/api/webhooks/1/a/extra",
    "http://discord.com/api/webhooks/1/a",
    "https://discord.com:8443/api/webhooks/1/a",
    "https://user:pass@discord.com/api/webhooks/1/a",
    "https://discord.com/api/webhooks/1/a?wait=true",
    "https://discord.com.evil.com/api/webhooks/1/a",
    "https://discord.gg/maple-street",
    "not a url",
  ])("rejects %s", (url) => expect(isDiscordWebhookUrl(url)).toBe(false));

  test("an invite link gets a message that says so", () => {
    expect(discordUrlProblem("https://discord.gg/maple-street")).toMatch(/invite link/);
    expect(discordUrlProblem("https://evil.com")).toMatch(/isn't a Discord webhook/);
  });
});
