# ADR 0004: Neighborhood scoping

- Status: accepted
- Date: 2026-11-25

**In one sentence:** every row belongs to a neighborhood that the server takes from the caller's membership, so adding more neighborhoods later is a UI and membership change, not a security retrofit.

## Context

The brief is one neighborhood. Building only for one would mean global queries everywhere, and adding a second neighborhood later would require auditing every function for leaks. Building full multi-tenancy (picker, invitations, creation) would cost days the brief doesn't ask for.

## Decision

- `neighborhoods` and `memberships` tables exist from day one. Tools, loans, events and deliveries carry a `neighborhoodId`, and indexes lead with it.
- Member and admin wrappers resolve the caller's membership and pass `ctx.neighborhoodId`. Handlers filter by it and never accept a neighborhood argument.
- Today `syncMe` joins every member to the single default neighborhood, and admins are admins of that neighborhood.

## Path to many neighborhoods

1. Let a member belong to several neighborhoods, with an "active neighborhood" stored per user or passed and checked against memberships in the wrappers.
2. Add invitations (a signed, single-use code mapped to a neighborhood) and a create-neighborhood flow whose creator becomes its admin.
3. Replace the `ADMIN_EMAILS` allow-list with per-neighborhood roles managed in the app. Clerk Organizations could provide invitations, but authorization would stay in Convex.

No query or loan rule changes, because they already filter by the neighborhood the wrapper provides.

## Alternatives considered

- **Global data now, scope later.** Cheapest today, but the most expensive and riskiest change later.
- **Clerk Organizations as the neighborhood.** Good for invitations, but it couples the domain model to the auth vendor and moves authorization data outside Convex.

## Consequences

- A small cost on every table: an extra field and a leading index column.
- There is no neighborhood picker in the UI, which is listed as a known limitation.
