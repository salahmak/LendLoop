"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { ErrorAlert, type LoanView } from "./bits";
import { formatRange, plural, rangeLength } from "./format";
import { ToolImage } from "./ToolImage";
import { useToast } from "./Toast";
import { useRun } from "./useRun";

/** A pending request for the lender: who, what, when, the note, and both answers. */
export function RequestCard({ loan }: { loan: LoanView }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const toast = useToast();
  const { run, busy, error } = useRun();

  return (
    <div className="action">
      <div className="who">
        <span className="thumb">
          <ToolImage category={loan.toolCategory} photoUrl={loan.toolPhotoUrl} />
        </span>
        <span className="t">
          <span>
            <b>{loan.borrowerFirstName}</b> wants to borrow your{" "}
            <Link href={`/loans/${loan._id}`}>
              <b>{loan.toolName}</b>
            </Link>
          </span>
          <span className="small muted tnum">
            {formatRange(loan.start, loan.end)} · {plural(rangeLength(loan.start, loan.end), "day")}
          </span>
        </span>
      </div>
      {loan.note && (
        <div className="note">
          <span className="lbl">{loan.borrowerFirstName}&apos;s note</span>
          {loan.note}
        </div>
      )}
      {error && <ErrorAlert title="That didn't work" message={error} />}
      <div className="btn-row">
        <button
          className="btn btn-secondary"
          disabled={busy}
          onClick={() =>
            run(
              () => decline({ loanId: loan._id }),
              () => toast(`Declined. ${loan.borrowerFirstName} will be told.`),
            )
          }
        >
          Decline
        </button>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            run(
              () => approve({ loanId: loan._id }),
              () => toast(`Approved. ${loan.borrowerFirstName} will be told.`),
            )
          }
        >
          Approve
        </button>
      </div>
    </div>
  );
}
