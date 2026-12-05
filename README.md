# LendLoop

A neighborhood tool-lending board. Neighbors list tools, ask to borrow them for a date range, and the lender approves, hands over, and marks the tool returned. Every step notifies the other person through n8n, and borrowers who keep a tool too long get one reminder a day.

Built with Next.js 16 (App Router), Clerk, self-hosted Convex, n8n, MinIO (S3-compatible photo storage) and TypeScript. Everything runs locally with one `docker compose` command.

- [Quick start](#quick-start)
- [Demo walkthrough](#demo-walkthrough)
- [Environment variables](#environment-variables)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [How notifications flow](#how-notifications-flow)
- [Security and data minimization](#security-and-data-minimization)
- [Where to find each evaluation criterion](#where-to-find-each-evaluation-criterion)
- [Developing](#developing)
- [Known limitations and what changes for production](#known-limitations-and-what-changes-for-production)
- [Decision records](#decision-records)

## Quick start

You need Docker (with Compose v2), Node.js 22.18 or newer, and a free [Clerk](https://clerk.com) account. Three manual steps come first; after that, one command starts everything.

### 1. Clerk setup (once, about 5 minutes)

1. Create a Clerk application (a development instance is fine). Sign-in with **email** is enough.
2. **User & authentication → User model:** turn on **First and last name** and make the first name required. Notifications greet people by first name.
3. **Integrations → Convex:** activate the integration. This lets Convex validate Clerk session tokens.
4. **Sessions → Customize session token**, paste:
   ```json
   {
     "email": "{{user.primary_email_address}}",
     "email_verified": "{{user.email_verified}}",
     "given_name": "{{user.first_name}}"
   }
   ```
   Convex reads these as `identity.email`, `identity.emailVerified` and `identity.givenName`.
5. From **API keys**, copy the publishable key, the secret key, and the **Frontend API URL** (looks like `https://your-app-12.clerk.accounts.dev`).

### 2. Secrets and `.env`

```bash
npm install
npm run init-secrets   # copies .env.example to .env and fills fresh random secrets
```

Open `.env` and fill the three Clerk values: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and `CLERK_JWT_ISSUER_DOMAIN` (the Frontend API URL).

### 3. Start the stack

```bash
docker compose up --build
```

Use `--build` every time you pull new code: the `convex-init` and `web` images contain the app code, and without it Compose reuses the old images.

The first start takes a few minutes. One-shot containers deploy the Convex functions, set their environment, seed demo data, and import and publish the n8n workflows. When `web` is up:

| What                                                          | URL                   |
| ------------------------------------------------------------- | --------------------- |
| App (`WEB_PORT` in `.env` moves it if 3000 is taken)          | http://127.0.0.1:3000 |
| Mailpit (every email lands here; nothing leaves your machine) | http://127.0.0.1:8025 |
| n8n editor                                                    | http://127.0.0.1:5678 |
| Convex dashboard                                              | http://127.0.0.1:6791 |
| MinIO (photo bucket; S3 API only, no console)                 | http://127.0.0.1:9000 |

**n8n owner (optional):** the workflows run without it. To look at them in the editor, open http://127.0.0.1:5678 once and create the owner account. The Convex dashboard asks for the admin key: `docker compose exec convex-backend ./generate_admin_key.sh`.

## Demo walkthrough

Demo mode (on by default) seeds a neighborhood with tools (each with an illustration uploaded to MinIO, drawn for this demo in `docker/seed-photos/`), six members, and one loan that is already overdue. Three of the members are yours to sign in as. On the app's sign-up page, use one of these emails, the matching first name, and the verification code **424242** (Clerk's fixed code for `+clerk_test` addresses; no email is sent):

| Role     | Email                          | First name |
| -------- | ------------------------------ | ---------- |
| Lender   | `sam+clerk_test@example.com`   | Sam        |
| Borrower | `ana+clerk_test@example.com`   | Ana        |
| Admin    | `priya+clerk_test@example.com` | Priya      |

Use a private window per person to stay signed in as two people at once.

1. **Request.** As Ana, open **Browse**, pick one of Sam's tools, choose dates, and send the request. Mailpit shows "Ana wants to borrow your …" for Sam within a second or two.
2. **Approve.** As Sam, open **Loans → Incoming** and approve. Ana gets an email. Any other request that overlaps those dates is declined automatically, and its borrower is told.
3. **Pick up and return.** As Sam, open the loan and mark it picked up, then returned. Ana is notified each time. The loan's **Activity** feed lists each step and each message, with whether it was sent.
4. **Overdue reminder.** The seeded overdue loan belongs to Ana. The reminder workflow runs daily at 09:00 (`APP_TIME_ZONE`). To run it now, either open `lendloop-overdue-daily` in n8n and click **Execute workflow**, or:
   ```bash
   docker compose exec -e N8N_RUNNERS_BROKER_PORT=5681 n8n n8n execute --id=llOverdueDaily01
   ```
   Ana gets one reminder. Running it again the same day sends nothing new.
5. **A failed delivery and a retry.** Stop Mailpit (`docker compose stop mailpit`) and cause any notification. Each attempt fails as unreachable, and Convex tries again 30 seconds later. After the third attempt (about three minutes), the delivery is recorded as `failed` with `CHANNEL_UNREACHABLE`. As Priya, open **Admin → Failed**: the message is listed with who it was for, the channel, and the code. Start Mailpit again (`docker compose start mailpit`) and press **Retry**: the email arrives and the row leaves the list.
6. **Discord instead of email.** In a Discord server you manage, open a channel's **Edit channel → Integrations → Webhooks → New Webhook** and copy its URL. In LendLoop, open **Settings**, choose **Discord**, paste the URL and save. Press **Send test**: the message appears in the channel, and the settings page shows "Delivered by Discord". The URL is stored encrypted and never shown again ([ADR 0005](docs/adr/0005-discord-ticket.md)). An invite link or any other URL is refused with a hint. **Remove** switches you back to email.
7. **Tool photos.** As Sam, list a tool or edit one of yours, choose **Add photos**, and pick one or more pictures (up to 8). The browser strips their location data, makes a 1600 px photo and a 600 px thumbnail of each, and uploads both straight to MinIO. Lists and the landing page load only the cover's thumbnail; **Make cover** picks which photo that is. The tool page shows each photo whole; click it for a full-screen viewer with zoom and arrow keys. Signed out, the landing page shows the cover only. Untick **Show the cover photo on the public page** and it disappears there but stays visible to members. See [ADR 0007](docs/adr/0007-tool-photos.md).
8. **Admin pages.** Priya also sees **All loans**, an **Audit log** (role grants, trusted lender changes, removed listings), and **Members**, where a switch marks someone as a trusted lender. Other members get no Admin tab, and the pages refuse them.

The public landing page at http://127.0.0.1:3000 (signed out) shows available tools without owner names.

## Screenshots

| Public landing page                           | Browse (signed in)                     | Tool page with its photos                        |
| --------------------------------------------- | -------------------------------------- | ------------------------------------------------ |
| ![Landing page](docs/screenshots/landing.png) | ![Browse](docs/screenshots/browse.png) | ![Tool photos](docs/screenshots/tool-photos.png) |

| Loan with its activity feed                        | Settings                                   | Admin → Failed                                          |
| -------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------- |
| ![Loan detail](docs/screenshots/loan-activity.png) | ![Settings](docs/screenshots/settings.png) | ![Failed deliveries](docs/screenshots/admin-failed.png) |

![Admin, all loans, at desktop width](docs/screenshots/admin-all-loans.png)

## Environment variables

`.env` is the single source. Compose passes values to the containers that need them, and `convex-init` copies the Convex ones into the Convex deployment.

| Variable                                   | Set by             | Used by       | Purpose                                                                       |
| ------------------------------------------ | ------------------ | ------------- | ----------------------------------------------------------------------------- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`        | you                | web           | Clerk browser key                                                             |
| `CLERK_SECRET_KEY`                         | you                | web           | Clerk server key                                                              |
| `CLERK_JWT_ISSUER_DOMAIN`                  | you                | Convex        | Clerk Frontend API URL; Convex validates tokens against it                    |
| `APP_TIME_ZONE`                            | default `UTC`      | Convex, n8n   | Where a calendar day starts: loan dates, "today", overdue, the 09:00 schedule |
| `ADMIN_EMAILS`                             | default demo admin | Convex        | Comma-separated verified emails that get the admin role at sign-in            |
| `DEMO_MODE`                                | default `true`     | Convex        | Seeds demo data and lets `+clerk_test` emails link to the demo members        |
| `CONVEX_INSTANCE_NAME`                     | default            | Convex        | Self-hosted instance name                                                     |
| `CONVEX_INSTANCE_SECRET`                   | `init-secrets`     | Convex        | Derives the Convex admin key                                                  |
| `CONVEX_TO_N8N_SECRET`                     | `init-secrets`     | Convex, n8n   | HMAC key for Convex → n8n requests                                            |
| `N8N_TO_CONVEX_SECRET`                     | `init-secrets`     | Convex, n8n   | HMAC key for n8n → Convex requests                                            |
| `DISCORD_URL_KEY`                          | `init-secrets`     | Convex        | Encrypts stored Discord webhook URLs                                          |
| `N8N_ENCRYPTION_KEY`                       | `init-secrets`     | n8n           | Encrypts n8n's stored credentials                                             |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `init-secrets`     | MinIO, Convex | Photo bucket credentials; Convex signs upload and read links with them        |
| `S3_PORT`                                  | default `9000`     | MinIO, Convex | Host port for MinIO, if 9000 is taken on your machine                         |
| `WEB_PORT`                                 | default `3000`     | web, MinIO    | Host port for the app, if 3000 is taken (MinIO accepts uploads from it)       |

Compose fails fast with a clear message if a required value is missing.

## Architecture

```mermaid
flowchart TB
  B[Browser] -->|127.0.0.1:3000| WEB[web: Next.js]
  B -->|127.0.0.1:3210 / 3211| CB[convex-backend]
  B -->|127.0.0.1:8025| MP[mailpit UI]
  B -->|127.0.0.1:5678| N8N[n8n editor]
  B -->|127.0.0.1:9000, presigned PUT/GET| S3[minio: photo bucket]
  CI[convex-init: deploy, env, bucket, seed, seed photos] --> CB
  CB -->|minio:9000, signed HEAD/DELETE| S3
  WEB -->|convex-backend:3210| CB
  CB -->|http://n8n:5678/webhook, signed| N8N
  N8N -->|http://convex-backend:3211/n8n/*, signed| CB
  N8N -->|SMTP mailpit:1025| MP
  CB -->|https JWKS| CL[Clerk cloud]
  NI[n8n-init: credentials, import, publish] --> N8N
```

- **Clerk proves who you are; Convex decides what you may do.** Every Convex function goes through one of seven wrappers in `convex/lib/access.ts` (public, identity, member, admin for queries and mutations, plus one public action for photo links), and a lint rule forbids the raw `query`/`mutation` builders elsewhere. See [ADR 0003](docs/adr/0003-clerk-authn-convex-authz.md).
- **Every row belongs to a neighborhood.** Member functions get the caller's neighborhood from their membership, never from the request. One neighborhood exists today; [ADR 0004](docs/adr/0004-neighborhood-scoping.md) is the path to many.
- **Loan rules are one table.** `convex/lib/loanRules.ts` maps (status, action) to the next status and who may do it. Every loan mutation goes through it, and overdue is computed, never stored.
- **Convex owns state; n8n owns sending.** Convex decides who gets told what and records every attempt. n8n verifies, formats and sends, and adding a channel needs no Convex change. See [ADR 0006](docs/adr/0006-channel-adapters.md).

Code map:

| Path                                                  | What lives there                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| `app/`, `components/`                                 | Next.js routes and UI (plain CSS from the approved design in `app/globals.css`) |
| `convex/lib/access.ts`                                | The seven access wrappers                                                       |
| `convex/tools.ts`, `convex/loans.ts`                  | Listings and the loan lifecycle                                                 |
| `convex/lib/events.ts`, `convex/lib/recipients.ts`    | Event log and the who-gets-notified table                                       |
| `convex/outbox.ts`, `convex/lib/delivery.ts`          | Delivery relay, status tracking, stale sweep, retry                             |
| `convex/http.ts`, `convex/n8n.ts`                     | Signed endpoints n8n calls                                                      |
| `convex/settings.ts`, `convex/discordTickets.ts`      | Notification channel, encrypted webhook, test send, single-use tickets          |
| `convex/activity.ts`, `convex/admin.ts`               | Loan activity feed; admin loans, failures, audit log, members                   |
| `convex/photos.ts`, `convex/lib/s3.ts`, `app/photos/` | Tool photos: presigned upload, access check, redirect to a short-lived link     |
| `n8n/build-workflows.mjs`                             | Source of every n8n workflow (generates `n8n/workflows/*.json`)                 |
| `n8n/init/`                                           | Credentials template and the import script                                      |

## How notifications flow

```mermaid
sequenceDiagram
  participant M as Convex mutation
  participant W as Workpool relay
  participant D as n8n dispatcher
  participant C as Convex HTTP actions
  participant A as Channel adapter
  M->>M: change loan + insert event + deliveries + enqueue jobs (one transaction)
  W->>W: build minimal payload from current data, sign
  W->>D: POST /webhook/lendloop-events
  D->>D: verify signature and timestamp
  D-->>W: 202 (delivery: pending → dispatched)
  D->>C: POST /n8n/deliveries/claim (signed)
  C-->>D: granted with adapter input, or refused
  D->>A: run the adapter for the destination
  A-->>D: { delivered, errorCode }
  D->>C: POST /n8n/deliveries/result (signed, idempotent)
```

1. **Transactional outbox.** The mutation that approves a loan also writes the event, one delivery row per recipient, and a queued relay job, all in one transaction. A notification can't be lost because the app crashed between "saved" and "sent", and nothing is sent for a change that rolled back. See [ADR 0002](docs/adr/0002-transactional-outbox.md).
2. **Relay.** A [workpool](https://www.convex.dev/components/workpool) job posts a small signed payload to n8n, retrying with backoff if n8n is down.
3. **Claim.** The n8n dispatcher checks the signature, answers 202, and asks Convex for the delivery. Convex grants each (delivery, attempt) exactly once, so a replayed or duplicated webhook sends nothing.
4. **Deliver.** A shared `lendloop-deliver` sub-workflow composes a channel-neutral message, picks the adapter for the destination (email or Discord), and reports `{ delivered, errorCode }` back to Convex.
5. **Overdue reminders.** `lendloop-overdue-daily` asks Convex which loans are overdue today and claims one reminder per (loan, day). The claim is the dedupe, so reruns are harmless.
6. **Failures are visible.** A failed send is stored on the delivery with a code (`CHANNEL_UNREACHABLE`, `CHANNEL_REJECTED`, `TIMEOUT`, …). A crashed workflow is reported by `lendloop-error-handler` into the `workflowFailures` table. Admins see both on **Admin → Failed**, and **Retry** sends a failed delivery again as a new attempt.

**Status only moves forward:** `pending → dispatched → sent | failed`. A late or duplicate report never overwrites a newer one. If n8n accepted a delivery but never reported back, a cron sweeps it after its 2-minute lease and sends it again as a new attempt, up to 3, then marks it `TIMEOUT`. An adapter that reports `CHANNEL_UNREACHABLE` (rate limit, outage) is re-sent the same way after 30 seconds; a refusal (`CHANNEL_REJECTED`) is final.

**At-least-once, not exactly-once.** Every notification is delivered at least once. In one rare case it can arrive twice: n8n sends the email but its result write-back is lost, the lease expires, and the sweep sends a second attempt. Preventing that would need the email provider to deduplicate (an idempotency key), which SMTP doesn't offer. The opposite failure, a silently lost notification, can't happen.

## Security and data minimization

- **Loopback only.** Every published port binds to `127.0.0.1`, because Docker publishes on all interfaces by default and bypasses host firewalls.
- **Signed in both directions.** Convex → n8n and n8n → Convex requests carry an HMAC-SHA256 signature over timestamp, method, path and the raw body, with separate keys per direction. They are rejected (401) when the signature is wrong or the timestamp is more than 5 minutes off. n8n compares in constant time.
- **Authorization in one place.** Wrappers plus a lint rule (above). The neighborhood comes from the caller's membership, never from arguments. Admin is an allow-list of verified emails.
- **Minimal payloads.** What leaves Convex is the delivery ID and attempt. The adapter input carries first names, the tool name, dates and status. It never includes the borrower's handover note, and the email address goes only to the email adapter. The payload is built at send time from current data, so a changed channel or name is respected.
- **Discord webhooks are credentials.** Stored AES-256-GCM encrypted, bound to their owner, never shown again. n8n gets a URL only by redeeming a single-use, two-minute ticket inside one Code node that outputs nothing but the result, and that workflow saves no successful runs. A scan of n8n's database after a Discord send finds no webhook URL. See [ADR 0005](docs/adr/0005-discord-ticket.md).
- **Escaping.** The email adapter HTML-escapes every interpolated value, and the Discord adapter escapes markdown and disables all mentions. A first name like `<a href=x>@everyone</a>` arrives as text.
- **Audit log.** Admin actions (trusted lender changes, removed listings) and role grants are recorded with who and when, and admins can read them on **Admin → Audit log**. Error codes are shown to admins only.
- **Secrets.** Secrets live only in `.env` (git-ignored), in Convex env, and in n8n credentials encrypted with `N8N_ENCRYPTION_KEY`. Workflow JSON references credentials by ID only. n8n Code nodes can't read env (`N8N_BLOCK_ENV_ACCESS_IN_NODE`) and can load only `crypto`.
- **Error text.** Errors are stored as codes from a closed set. Any message is capped at 200 characters with URLs removed, so a webhook URL in an error never lands in the database.
- **Retention.** n8n prunes execution data after 7 days.
- **Public page.** The signed-out landing page lists available tools by name and category, without owner names. It also shows each tool's cover thumbnail, a deliberate step beyond the brief's "name and category only" for a more inviting page. The owner can turn this off per listing, location data is stripped from every photo, and the other photos are for members only. See [ADR 0007](docs/adr/0007-tool-photos.md#why-the-public-page-shows-photos-at-all).
- **Tool photos.** The browser re-encodes each photo before upload, which removes EXIF data such as GPS position. Uploads use a 5-minute URL signed for one key, the JPEG type and the exact size (at most 5 MB), so the bucket refuses anything else. The bucket is private. Every image load gets a link valid for 10 minutes at most, issued only after Convex checks who is asking: the cover for anyone unless the owner hides it, every other photo for members only. Removing a photo deletes both sizes from the bucket. See [ADR 0007](docs/adr/0007-tool-photos.md).

## Where to find each evaluation criterion

| Criterion                                                | Where                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code structure and clarity                               | [Architecture](#architecture) code map; `convex/lib/access.ts`, `convex/lib/loanRules.ts`, `convex/lib/recipients.ts`                                                                                                                                     |
| Security-minded thinking                                 | [Security and data minimization](#security-and-data-minimization); [ADR 0003](docs/adr/0003-clerk-authn-convex-authz.md), [ADR 0005](docs/adr/0005-discord-ticket.md), [ADR 0007](docs/adr/0007-tool-photos.md); `convex/lib/hmac.ts`, `convex/lib/s3.ts` |
| UX and practicality                                      | [Demo walkthrough](#demo-walkthrough); the app at phone width and desktop                                                                                                                                                                                 |
| Integration design, reliability and error handling (n8n) | [How notifications flow](#how-notifications-flow); [ADR 0002](docs/adr/0002-transactional-outbox.md), [ADR 0006](docs/adr/0006-channel-adapters.md); `n8n/build-workflows.mjs`                                                                            |
| Documentation and reasoning                              | This README and [`docs/adr/`](docs/adr/)                                                                                                                                                                                                                  |

## Developing

```bash
npm test              # Vitest: Convex functions (convex-test) and pure modules
npm run typecheck
npm run lint
npm run n8n:build     # regenerate n8n/workflows/*.json after editing n8n/build-workflows.mjs
docker compose run --rm --no-deps n8n-init   # re-import workflows into a running n8n
npm run check:workflows   # fail if workflow JSON holds a secret, webhook URL or credential data
npm run e2e:smoke     # against the running stack: event -> outbox -> n8n -> Mailpit -> "sent"
```

CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests, `check:workflows` and a gitleaks scan of the history on every push. The smoke test needs the docker stack, so it runs locally; it needs `.env.local` from `scripts/write-env-local.sh`.

To run Next.js on the host against the compose backend: `scripts/write-env-local.sh` writes `.env.local` (Convex URL and admin key), then run `npx convex dev --once` to push function changes and `npm run dev -- -p 3001` for the app.

**Design note.** The UI was designed first as an HTML prototype, then ported to plain CSS in `app/globals.css` instead of a component library such as shadcn/ui. That means fewer dependencies and an exact match to the reviewed design. One token changed: `--line-strong` is darker than in the prototype (`#8a93a0` light, `#646e7c` dark) so field borders reach 3:1 contrast.

## Known limitations and what changes for production

- **One neighborhood.** The schema and access layer are scoped per neighborhood, but there is no picker, invite flow or neighborhood creation. See [ADR 0004](docs/adr/0004-neighborhood-scoping.md).
- **Clerk changes don't flow back.** Deleting a user or changing a name in Clerk isn't synced to Convex, because Clerk webhooks can't reach a local Convex. Production would add a signed Clerk webhook endpoint.
- **Demo linking is demo-only.** Linking a sign-in to a seeded member by email is allowed only in demo mode, only for `+clerk_test` emails, and only once. Production turns `DEMO_MODE` off.
- **No admin promotion UI.** Admins come from `ADMIN_EMAILS`.
- **Photo storage key.** Convex signs with MinIO's root key. Production uses a key allowed only to read, write and delete objects in the photos bucket, plus a lifecycle rule for uploads that were never finished ([ADR 0007](docs/adr/0007-tool-photos.md)). MinIO's own images were withdrawn in 2025, so compose uses Chainguard's build, pinned by digest. In production the same code points at AWS S3 or Cloudflare R2.
- **Seeded loans have short histories.** The demo seed inserts loans directly, so their activity feed starts at the seeded state. Loans you create in the app show every step.

What changes for production:

- **Hosting.** A real SMTP provider with SPF/DKIM, TLS everywhere, n8n in queue mode with Postgres, and Convex Cloud or a hardened self-hosted backend with backups.
- **Secrets.** A managed secret store (for example AWS Secrets Manager or Vault) instead of `.env`, with rotation. The HMAC keys can rotate by accepting two keys for a while. `DISCORD_URL_KEY` rotation needs a second key version: the envelope already carries `v`, but re-encryption isn't built.
- **User sync.** A signed Clerk webhook endpoint for deleted users and name changes.
- **Observability.** Error tracking (Sentry) and metrics and logs (Datadog or similar), with alerts on `failed` deliveries, `workflowFailures` and outbox age.
- **n8n log hygiene.** n8n Enterprise can redact execution data. Here the Discord adapter already saves no successful runs, and executions are pruned after 7 days.
- **Rate limiting.** On borrow requests and test notifications, per member.
- **More subscribers.** n8n is the only subscriber to events. A general webhook subscription system (per-subscriber secrets, retries and a dead-letter view) is the next step if other systems need events.
- **More neighborhoods.** A picker, invitations and per-neighborhood admins, following [ADR 0004](docs/adr/0004-neighborhood-scoping.md).

## Decision records

Code comments cite requirement and decision IDs (`R3`, `KTD5`) from the planning document, which isn't part of this repository. The decisions that shaped the design are recorded here:

- [0001 Runtime assumptions checked on day 1](docs/adr/0001-runtime-assumptions.md)
- [0002 Transactional outbox for notifications](docs/adr/0002-transactional-outbox.md)
- [0003 Clerk for authentication, Convex for authorization](docs/adr/0003-clerk-authn-convex-authz.md)
- [0004 Neighborhood scoping](docs/adr/0004-neighborhood-scoping.md)
- [0005 Discord webhooks reach n8n only through a single-use ticket](docs/adr/0005-discord-ticket.md)
- [0006 Channel adapters in n8n](docs/adr/0006-channel-adapters.md)
- [0007 Tool photos in S3-compatible storage, through presigned URLs](docs/adr/0007-tool-photos.md)
