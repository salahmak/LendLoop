/**
 * Who hears about each event (KTD12, R38). One table, so adding an event type
 * forces a decision here. Audit-only events notify nobody.
 */
import type { Id } from "../_generated/dataModel";
import type { EventType } from "./events";

export type RecipientFacts = {
  type: EventType;
  actorId?: Id<"users">;
  subjectUserId?: Id<"users">;
  loan?: { lenderId: Id<"users">; borrowerId: Id<"users"> };
  tool?: { ownerId: Id<"users"> };
};

type Rule = (f: RecipientFacts) => (Id<"users"> | undefined)[];

const lender: Rule = (f) => [f.loan?.lenderId];
const borrower: Rule = (f) => [f.loan?.borrowerId];
const nobody: Rule = () => [];

const RULES: Record<EventType, Rule> = {
  loan_requested: lender,
  loan_approved: borrower,
  loan_declined: borrower,
  loan_auto_declined: borrower,
  // The counterpart of whoever cancelled.
  loan_cancelled: (f) => [f.actorId === f.loan?.borrowerId ? f.loan?.lenderId : f.loan?.borrowerId],
  loan_picked_up: borrower,
  loan_returned: borrower,
  overdue_reminder: borrower,
  // One event per declined request, so each borrower hears once.
  tool_deleted: borrower,
  // Per affected loan: its borrower. The event without a loan: the owner.
  tool_removed_by_admin: (f) => (f.loan ? [f.loan.borrowerId] : [f.tool?.ownerId]),
  trusted_lender_set: nobody,
  trusted_lender_unset: nobody,
  role_granted: nobody,
  role_revoked: nobody,
  test_notification: (f) => [f.subjectUserId],
};

export function recipientsFor(facts: RecipientFacts): Id<"users">[] {
  return [...new Set(RULES[facts.type](facts).filter((id) => id !== undefined))];
}
