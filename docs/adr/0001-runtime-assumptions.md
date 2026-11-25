# ADR 0001: Runtime assumptions checked on day 1

- Status: accepted
- Date: 2026-11-25

**In one sentence:** before building features, we proved the four assumptions the design rests on by running them against the real local stack, and all four held.

## Context

The architecture depends on things the docs do not fully guarantee for a self-hosted, offline setup. Building a week of features on an unverified assumption would be expensive to undo, so U1 tested each one with throwaway code (since deleted).

## Results

| Check                                          | What we ran                                                                                                                    | Result                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| A. Convex reaches n8n by compose hostname      | A Convex action called `fetch("http://n8n:5678/healthz")`                                                                      | `200 {"status":"ok"}`                                                                            |
| B. Convex components run on self-hosted Convex | Installed `@convex-dev/workpool`, enqueued one succeeding and one failing action (2 attempts)                                  | Both `onComplete` callbacks fired, with `success` and `failed` results                           |
| C. The n8n Code node can sign and send         | A Code node ran `require('crypto')`, `crypto.timingSafeEqual`, `this.helpers.httpRequest` to Mailpit, and tried to read `$env` | HMAC computed, `timingSafeEqual` available, Mailpit answered `v1.34.0`, env access blocked       |
| D. Clerk identity claims reach Convex          | Signed in with Clerk test accounts and logged `ctx.auth.getUserIdentity()`                                                     | `email`, `emailVerified: true` (boolean) and `givenName` present; `subject` is the Clerk user ID |

## Decisions and consequences

- **Admin key without a manual step.** The backend image ships `generate_key`, which derives the admin key from `INSTANCE_NAME` and `INSTANCE_SECRET`. A one-shot `convex-admin-key` container writes it to a private volume, and `convex-init` deploys with it. A fresh clone needs no copy-paste of keys.
- **Clerk setup has three required dashboard steps.** The Convex integration must be switched on: Convex's Clerk provider only uses the session token when it carries `aud: "convex"`, and otherwise asks for a `convex` JWT template, which returns 404. Names must be enabled, or `givenName` is missing. And the session token needs the custom `email`, `email_verified` and `given_name` claims. Convex exposes them in camelCase. The README lists all three steps.
- **`givenName` can still be missing** for accounts created before names were enabled. Membership sync falls back to a neutral display name rather than failing.
- **Pinned images:** Convex backend and dashboard `3d585751a2de8c9066dc3fc5ac18340c1ef48810`, n8n `2.48.8`, Mailpit `v1.34.0`.
- **Host development needs `.env.local`.** Without `CONVEX_SELF_HOSTED_URL` and the admin key, `npx convex dev` silently creates a separate anonymous local deployment. `scripts/write-env-local.sh` writes the right values.
- **n8n CLI runs alongside the server** need their own task-broker port (`N8N_RUNNERS_BROKER_PORT`), because the running server already holds 5679.
- **Next.js 16 with Cache Components:** Clerk's server `<Show>` reads request headers, so it must sit inside `<Suspense>`, or the route fails to prerender.
