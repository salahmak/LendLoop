# ADR 0002: Transactional outbox for notifications

- Status: accepted
- Date: 2026-11-25

**In one sentence:** a state change and the record of who must be told about it are written in the same transaction, so a notification can never be lost or sent for a change that didn't happen.

## Context

Every loan transition notifies someone. The naive approach, calling n8n from the mutation or from an action after it, has two failure modes. A crash between "saved" and "sent" loses the notification. A send that happens before a rollback announces a change that never happened. Convex mutations can't call the network, which forces the question anyway.

## Decision

- The mutation that changes state also inserts an immutable `events` row, one `deliveries` row per recipient (from one rules table, `convex/lib/recipients.ts`), and one [workpool](https://www.convex.dev/components/workpool) job per delivery. All four commit or none do.
- The workpool job builds the payload from current data at send time, signs it, and posts it to n8n, retrying with backoff while n8n is down.
- Delivery status only moves forward (`pending → dispatched → sent | failed`), and each write names the attempt it belongs to. A result for an older attempt changes nothing.
- n8n must claim a (delivery, attempt) before sending. Convex grants each claim once, so duplicates stop there.
- A cron sends a stale `dispatched` delivery again as a new attempt (up to 3), then marks it `TIMEOUT`. Admins can retry `failed` ones.

## Alternatives considered

- **Call n8n directly from an action after the mutation.** Simpler, but loses notifications on a crash and has no retry or status.
- **Let n8n poll Convex for pending work.** Also durable, but adds latency and a polling loop to secure and tune, and puts scheduling logic in n8n.
- **Exactly-once delivery.** Not achievable over SMTP or Discord webhooks, which have no idempotency keys. We chose at-least-once and documented the narrow duplicate window.

## Consequences

- Every notification has a row with status, attempt and error code, which the activity feed and the admin failure list read.
- A duplicate is possible only when n8n sent the message but its result never arrived and the lease expired. This is documented in the README.
- More moving parts than a direct call: workpool, a cron, and claim and result endpoints. Each is small and covered by tests (`convex/outbox.test.ts`, `convex/http.test.ts`).
