# ADR 0005: Discord webhooks reach n8n only through a single-use ticket

- Status: accepted
- Date: 2026-11-25

**In one sentence:** A Discord webhook URL is a credential (anyone holding it can post as that channel), so Convex stores it encrypted and n8n gets it only by redeeming a single-use, two-minute ticket inside one sealed step that never outputs it.

## Context

Members can choose Discord and paste their channel's webhook URL. That URL is a bearer credential: it needs no other secret to post. Two places could leak it:

- **The database.** A plaintext column would be visible to anyone with dashboard or backup access.
- **n8n's execution history.** n8n saves each node's input and output for every run. Any node that receives the URL, including a reusable "call Convex" sub-workflow, would write it into the execution log. n8n has had this exact class of problem in its own credential handling ([CVE-2026-65589](https://nvd.nist.gov/vuln/detail/CVE-2026-65589), credentials persisted in execution records), so we assume its run data is not a safe place for a secret.

The common industry answer is to have the backend send the message itself. That would work, but it would leave n8n as a pass-through for email only and go against the brief's request to keep n8n in the notification path (see ADR 0006).

## Decision

1. **Encrypted at rest.** The URL is stored as an AES-256-GCM envelope `{ v: 1, iv, ct }` keyed by `DISCORD_URL_KEY` in Convex env. The owner's user ID is bound in as additional authenticated data, so an envelope copied onto another user's row doesn't decrypt. The UI never shows it again after saving.
2. **A ticket instead of the URL.** When n8n claims a Discord delivery, the claim response carries a ticket, not a destination. The ticket is 32 random bytes. Convex stores only its SHA-256 hash, bound to that delivery and attempt, and it expires after 2 minutes.
3. **One sealed step redeems it.** In `adapter-discord`, a single Code node:
   - posts the signed ticket to `POST /n8n/discord/redeem`, which returns the URL once and 404 after that;
   - checks the URL format again (n8n posts only to a Discord webhook, whatever it was given);
   - posts the message with `allowed_mentions: { parse: [] }` and the text markdown-escaped;
   - catches every error and outputs only `{ delivered, errorCode }`.
     The URL is never a node output, never logged, and the workflow doesn't save successful runs.
4. **n8n holds no decryption key.** Decrypting inside n8n would need env access in Code nodes. That setting (`N8N_BLOCK_ENV_ACCESS_IN_NODE`) also exposes n8n's own master key, so it stays blocked.

The model is [HashiCorp Vault response wrapping](https://developer.hashicorp.com/vault/docs/concepts/response-wrapping): hand out a short-lived, single-use token that unwraps the secret, rather than the secret itself, so interception is detectable and short-lived.

## Alternatives considered

- **Convex posts to Discord.** This is simpler, and it's what most products do. We rejected it because n8n would no longer deliver Discord messages, and the channel-adapter design (ADR 0006) would have one channel outside it.
- **Decrypt in n8n.** This needs a key in n8n and env access in Code nodes, which widens what a compromised workflow can read.
- **Send the URL in the claim response.** This is the simplest option, but the URL would then sit in n8n's execution history for every Discord message.
- **One shared bot that DMs members by user ID.** Members wouldn't paste a credential at all, but each one would have to join a server with the bot and link their Discord ID. That is more setup for a neighborhood board. We kept per-member webhooks with the protections above.

## Consequences

- A stolen ticket is useless after one redemption or two minutes. A replayed claim gets no new ticket, because a claim grants each (delivery, attempt) only once.
- Discord's own answer drives the error code: a deleted webhook gives `CHANNEL_REJECTED`, and rate limits or outages give `CHANNEL_UNREACHABLE`, which Convex retries as a new attempt after 30 seconds, up to 3 attempts.
- **Verified:** after a Discord test send, a scan of every row in n8n's SQLite database finds no `discord.com/api/webhooks` string.
- **Key rotation** is not built. The envelope carries a version so a second key can be added later. Until then, rotating `DISCORD_URL_KEY` means members re-enter their webhooks.
