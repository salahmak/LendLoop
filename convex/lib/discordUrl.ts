/**
 * The only Discord URLs LendLoop stores or posts to (AE7): an https webhook on
 * discord.com or discordapp.com, with no port, credentials, query or extra
 * path. Anything else could point n8n at another host (SSRF).
 */
const HOSTS = new Set(["discord.com", "discordapp.com"]);
const WEBHOOK_PATH = /^\/api\/webhooks\/\d{1,25}\/[\w-]{1,100}$/;

export function isDiscordWebhookUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    HOSTS.has(url.hostname) &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    WEBHOOK_PATH.test(url.pathname)
  );
}

const HOW_TO =
  "In Discord, open Channel settings, then Integrations, then Webhooks, and copy the webhook URL.";

/** Why a pasted value was refused, in words that say how to fix it. */
export function discordUrlProblem(value: string): string {
  const isInvite = /discord(app)?\.(gg|com\/invite)/i.test(value);
  return `${isInvite ? "That's an invite link, not a webhook." : "That isn't a Discord webhook URL."} ${HOW_TO}`;
}
