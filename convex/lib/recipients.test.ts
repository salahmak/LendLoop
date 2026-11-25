import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import type { EventType } from "./events";
import { recipientsFor } from "./recipients";

const lender = "lender" as Id<"users">;
const borrower = "borrower" as Id<"users">;
const owner = "owner" as Id<"users">;
const admin = "admin" as Id<"users">;
const loan = { lenderId: lender, borrowerId: borrower };

describe("recipient table (KTD12, R38)", () => {
  const cases: [EventType, Id<"users">[]][] = [
    ["loan_requested", [lender]],
    ["loan_approved", [borrower]],
    ["loan_declined", [borrower]],
    ["loan_auto_declined", [borrower]],
    ["loan_picked_up", [borrower]],
    ["loan_returned", [borrower]],
    ["overdue_reminder", [borrower]],
    ["tool_deleted", [borrower]],
    ["trusted_lender_set", []],
    ["trusted_lender_unset", []],
    ["role_granted", []],
    ["role_revoked", []],
  ];
  test.each(cases)("%s notifies %j", (type, expected) => {
    expect(recipientsFor({ type, loan, tool: { ownerId: lender } })).toEqual(expected);
  });

  test("a cancellation notifies the other party", () => {
    expect(recipientsFor({ type: "loan_cancelled", actorId: borrower, loan })).toEqual([lender]);
    expect(recipientsFor({ type: "loan_cancelled", actorId: lender, loan })).toEqual([borrower]);
  });

  test("admin removal notifies each affected borrower and, once, the owner", () => {
    const tool = { ownerId: owner };
    expect(recipientsFor({ type: "tool_removed_by_admin", actorId: admin, loan, tool })).toEqual([
      borrower,
    ]);
    expect(recipientsFor({ type: "tool_removed_by_admin", actorId: admin, tool })).toEqual([owner]);
  });

  test("a test notification goes to the member who asked for it", () => {
    expect(recipientsFor({ type: "test_notification", subjectUserId: owner })).toEqual([owner]);
  });
});
