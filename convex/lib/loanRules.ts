/**
 * The loan state machine as one table (KTD5, R10, R11). Every loan mutation
 * asks `nextStatus` before writing, so no code path can skip a rule.
 */
import type { Infer } from "convex/values";
import type { vLoanStatus } from "../schema";
import { appError } from "./errors";

export type LoanStatus = Infer<typeof vLoanStatus>;
export type LoanAction = "approve" | "decline" | "cancel" | "pick_up" | "return";
/** "system" is the app acting on its own, such as an auto-decline on approval. */
export type LoanActor = "lender" | "borrower" | "admin" | "system";

type Rule = { to: LoanStatus; by: LoanActor[] };

const TRANSITIONS: Partial<Record<LoanStatus, Partial<Record<LoanAction, Rule>>>> = {
  requested: {
    approve: { to: "approved", by: ["lender"] },
    decline: { to: "declined", by: ["lender", "admin", "system"] },
    cancel: { to: "cancelled", by: ["borrower"] },
  },
  approved: {
    pick_up: { to: "picked_up", by: ["lender"] },
    cancel: { to: "cancelled", by: ["lender", "borrower", "admin"] },
  },
  picked_up: {
    return: { to: "returned", by: ["lender"] },
  },
};

/** The status after `action`, or a CONFLICT / FORBIDDEN error. */
export function nextStatus(status: LoanStatus, action: LoanAction, actor: LoanActor): LoanStatus {
  const rule = TRANSITIONS[status]?.[action];
  if (!rule)
    throw appError(
      "CONFLICT",
      `This loan is ${status.replaceAll("_", " ")} and can't be changed that way.`,
    );
  if (!rule.by.includes(actor)) throw appError("FORBIDDEN");
  return rule.to;
}

/** Overdue is derived, never stored (R13): picked up and past the end date. */
export function isOverdue(loan: { status: LoanStatus; end: string }, today: string): boolean {
  return loan.status === "picked_up" && loan.end < today;
}

/** Declined or cancelled: the loan ended without the tool changing hands. */
export function isClosed(status: LoanStatus): boolean {
  return status === "declined" || status === "cancelled";
}

/** Loans still in play: waiting for an answer, booked, or out. */
export const OPEN_STATUSES: LoanStatus[] = ["requested", "approved", "picked_up"];
/** Loans holding the tool's days: approved or out. */
export const BOOKED_STATUSES: LoanStatus[] = ["approved", "picked_up"];
