# ADR 0003: Clerk for authentication, Convex for authorization

- Status: accepted
- Date: 2026-11-25

**In one sentence:** Clerk proves who someone is, and every permission decision happens in Convex through six named wrappers that a lint rule makes impossible to skip.

## Context

Convex functions are public endpoints: anyone with the deployment URL can call them. Checking permissions inside each function by hand is the classic way to miss one. Clerk can carry roles in its tokens, but then the rules live in a dashboard instead of in reviewed code.

## Decision

- Clerk handles sign-up, sign-in and sessions. Its native Convex integration plus three custom session claims (`email`, `email_verified`, `given_name`) give Convex a verified identity.
- `convex/lib/access.ts` exports six wrappers: `publicQuery` (only the public tool list), `identityMutation` (only `syncMe`), `memberQuery`/`memberMutation`, and `adminQuery`/`adminMutation`. Member wrappers resolve the user, membership and neighborhood and hand them to the handler.
- ESLint forbids importing raw `query`/`mutation`/`action` builders anywhere except `access.ts`. Internal functions, which clients can't call, stay allowed.
- Membership and role are stored in Convex. `syncMe` runs on sign-in, creates the member, and grants admin only to verified emails on the `ADMIN_EMAILS` allow-list, with an audit event when the role changes.
- Rules about resources (the lender approves, the borrower cancels) live in the handlers and the loan transition table, and are tested per actor.

## Alternatives considered

- **Roles in Clerk metadata or Organizations.** The rules would live outside the repo, and every check would trust token contents that are only as fresh as the session.
- **Row-level security helpers.** Powerful, but harder to read than "this function is an admin mutation".

## Consequences

- A new function can't be exposed without choosing its access level, and code review sees that choice in one word.
- The neighborhood always comes from the membership, never from arguments, so cross-neighborhood access needs no per-function check (see ADR 0004).
- Profile changes and deletions in Clerk aren't synced back, because Clerk webhooks can't reach a local Convex. This is a known limitation.
