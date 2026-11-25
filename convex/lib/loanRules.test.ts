import { describe, expect, test } from "vitest";
import { isOverdue, nextStatus, type LoanAction, type LoanActor } from "./loanRules";
import type { LoanStatus } from "./loanRules";

const STATUSES: LoanStatus[] = [
  "requested",
  "approved",
  "declined",
  "cancelled",
  "picked_up",
  "returned",
];
const ACTIONS: LoanAction[] = ["approve", "decline", "cancel", "pick_up", "return"];
const ACTORS: LoanActor[] = ["lender", "borrower", "admin", "system"];

// R10, R11, R8, R12: the only allowed (status, action, actor) triples.
const ALLOWED: Record<string, LoanStatus> = {
  "requested approve lender": "approved",
  "requested decline lender": "declined",
  "requested decline admin": "declined",
  "requested decline system": "declined",
  "requested cancel borrower": "cancelled",
  "approved pick_up lender": "picked_up",
  "approved cancel lender": "cancelled",
  "approved cancel borrower": "cancelled",
  "approved cancel admin": "cancelled",
  "picked_up return lender": "returned",
};

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}

describe("loan transition table (KTD5)", () => {
  for (const status of STATUSES) {
    for (const action of ACTIONS) {
      for (const actor of ACTORS) {
        const key = `${status} ${action} ${actor}`;
        const expected = ALLOWED[key];
        test(`${key} → ${expected ?? "rejected"}`, () => {
          if (expected) {
            expect(nextStatus(status, action, actor)).toBe(expected);
          } else {
            expect(["CONFLICT", "FORBIDDEN"]).toContain(
              codeOf(() => nextStatus(status, action, actor)),
            );
          }
        });
      }
    }
  }

  test("a wrong actor on a valid move is FORBIDDEN, an invalid move is CONFLICT", () => {
    expect(codeOf(() => nextStatus("requested", "approve", "borrower"))).toBe("FORBIDDEN");
    expect(codeOf(() => nextStatus("picked_up", "cancel", "lender"))).toBe("CONFLICT");
  });
});

describe("isOverdue (R13)", () => {
  const loan = { status: "picked_up" as const, end: "2030-03-07" };

  test("is false on the end date itself and true the day after", () => {
    expect(isOverdue(loan, "2030-03-07")).toBe(false);
    expect(isOverdue(loan, "2030-03-08")).toBe(true);
  });

  test("only picked-up loans can be overdue", () => {
    expect(isOverdue({ ...loan, status: "approved" }, "2030-04-01")).toBe(false);
    expect(isOverdue({ ...loan, status: "returned" }, "2030-04-01")).toBe(false);
  });
});
