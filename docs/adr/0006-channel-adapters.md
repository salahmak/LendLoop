# ADR 0006: Channel adapters in n8n

- Status: accepted
- Date: 2026-11-25

**In one sentence:** Convex decides who is told what and keeps the record, while n8n turns that into a message and sends it through one adapter per channel that shares one contract, so a new channel needs no Convex change.

## Context

The brief asks for n8n in the loop. If n8n only forwarded payloads, it would add a hop without adding value. If it held business rules (who is overdue, who should be told), those rules would be split between two systems, and the n8n half would be untested.

## Decision

- **Convex owns the rules and the state:** recipients, overdue, dedupe (claims), delivery status, and the activity record.
- **n8n owns delivery.** The workflows are:
  - `lendloop-dispatcher` verifies the signature, answers 202, and claims.
  - `lendloop-deliver` composes a channel-neutral message (subject plus lines), routes on the claimed destination, runs the adapter, and writes the result back.
  - `adapter-email` and `adapter-discord` render and send. The Discord adapter redeems a single-use ticket for the webhook URL (ADR 0005).
  - `lendloop-overdue-daily` schedules reminders.
  - `lendloop-error-handler` reports crashed executions.
  - `lendloop-convex-call` signs every request back to Convex.
- **Adapter contract.** The input, returned by a granted claim, is `{ deliveryId, attempt, template, recipient: { firstName }, destination: { email } | { ticket }, data, message }`. The output is `{ delivered, errorCode? }`, with codes from a closed set.
- **Workflows are code.** `n8n/build-workflows.mjs` generates the JSON with fixed IDs, and `n8n-init` imports credentials from env and publishes the workflows on every start.

## Adding a channel

Write `adapter-<name>` (Execute Workflow Trigger in, `{ delivered, errorCode }` out), add its branch to the switch in `lendloop-deliver`, and teach the claim which destination to return for that channel. The recipient rules, outbox and status tracking stay as they are.

## Alternatives considered

- **Convex sends email and Discord itself.** This is the common industry setup, and it would make n8n decorative.
- **All logic in n8n.** That splits the domain between two systems, and visual workflows are hard to unit test.
- **Workflows built only in the UI and exported.** Fine to start, but generated JSON makes the logic reviewable as code and keeps node IDs stable.

## Consequences

- One extra hop per notification, and the dispatcher depends on Convex being reachable to claim.
- Every n8n → Convex call is signed and idempotent, so n8n can retry freely.
- The Code-node JavaScript can't import repo modules. Small constants such as error codes are repeated there and marked to match `convex/schema.ts`.
