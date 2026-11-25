"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { BOOKED_STATUSES, isClosed, OPEN_STATUSES, type LoanAction } from "@/convex/lib/loanRules";
import { ActivityFeed } from "./ActivityFeed";
import { AppShell } from "./AppShell";
import {
  AvailabilityStatus,
  closedReason,
  Empty,
  ErrorAlert,
  ListSkeleton,
  LoanBadge,
  LoanRow,
  SectionHeader,
  type LoanView,
} from "./bits";
import { daysLate, formatDay, formatRange, formatStampDay, plural } from "./format";
import { Icon } from "./Icon";
import { ToolImage } from "./ToolImage";
import { RequestCard } from "./RequestCard";
import { ConfirmSheet } from "./Sheet";
import { useToast } from "./Toast";
import { useRun } from "./useRun";

const TABS = [
  { href: "/my/incoming", label: "Incoming" },
  { href: "/my/requests", label: "My requests" },
  { href: "/my/listings", label: "My listings" },
];

/** The three loan lists from the brief (R14), as one page with tabs. */
function LoansPage({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <AppShell title="Loans">
      <nav className="seg" aria-label="Loan lists">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </AppShell>
  );
}

function Section({
  title,
  loans,
  viewer,
}: {
  title: string;
  loans: LoanView[];
  viewer: "lender" | "borrower";
}) {
  if (loans.length === 0) return null;
  return (
    <>
      <SectionHeader title={title} />
      <div className="list">
        {loans.map((loan) => (
          <LoanRow key={loan._id} loan={loan} viewer={viewer} />
        ))}
      </div>
    </>
  );
}

// ---------- incoming ----------

export function IncomingView() {
  return (
    <LoansPage>
      <Incoming />
    </LoansPage>
  );
}

function Incoming() {
  const loans = useQuery(api.loans.incomingRequests);
  if (!loans) return <ListSkeleton />;
  if (loans.length === 0) {
    return (
      <Empty
        icon="hand"
        title="No requests yet"
        actions={
          <Link className="btn btn-secondary" href="/tools/new">
            List a tool
          </Link>
        }
      >
        When a neighbor asks to borrow one of your tools, it shows up here.
      </Empty>
    );
  }
  const waiting = loans.filter((l) => l.status === "requested");
  return (
    <>
      {waiting.length > 0 && (
        <>
          <SectionHeader title="Waiting for you" count={waiting.length} />
          {waiting.map((loan) => (
            <RequestCard key={loan._id} loan={loan} />
          ))}
        </>
      )}
      <Section
        title="Active"
        viewer="lender"
        loans={loans.filter((l) => BOOKED_STATUSES.includes(l.status))}
      />
      <Section
        title="Past"
        viewer="lender"
        loans={loans.filter((l) => !OPEN_STATUSES.includes(l.status))}
      />
    </>
  );
}

// ---------- my requests ----------

export function MyRequestsView() {
  return (
    <LoansPage>
      <MyRequests />
    </LoansPage>
  );
}

function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  if (!loans) return <ListSkeleton />;
  if (loans.length === 0) {
    return (
      <Empty
        icon="search"
        title="You haven't asked to borrow anything"
        actions={
          <Link className="btn btn-primary" href="/tools">
            Browse tools
          </Link>
        }
      >
        Find a tool, pick your dates, and the owner gets your request.
      </Empty>
    );
  }
  return (
    <>
      <Section
        title="Active"
        viewer="borrower"
        loans={loans.filter((l) => OPEN_STATUSES.includes(l.status))}
      />
      <Section
        title="Past"
        viewer="borrower"
        loans={loans.filter((l) => !OPEN_STATUSES.includes(l.status))}
      />
    </>
  );
}

// ---------- my listings ----------

export function MyListingsView() {
  return (
    <LoansPage>
      <MyListings />
    </LoansPage>
  );
}

function MyListings() {
  const tools = useQuery(api.loans.myListingsWithLoans);
  if (!tools) return <ListSkeleton />;
  const listButton = (
    <Link className="btn btn-secondary btn-block" href="/tools/new">
      <Icon name="plus" />
      List a tool
    </Link>
  );
  if (tools.length === 0) {
    return (
      <Empty icon="grid" title="You aren't lending anything yet" actions={listButton}>
        List a tool you&apos;re happy to lend for a few days at a time.
      </Empty>
    );
  }
  return (
    <>
      <div className="list" style={{ paddingTop: 8 }}>
        {tools.map((tool) => {
          const loan = tool.currentLoan;
          const line = listingLine(tool);
          return (
            <Link className="row" key={tool._id} href={`/tools/${tool._id}`}>
              <span className="thumb">
                <ToolImage category={tool.category} photoUrl={tool.photoUrl} />
              </span>
              <span className="t">
                <b>{tool.name}</b>
                <span>{line}</span>
              </span>
              <span className="end">
                {loan ? (
                  <LoanBadge loan={loan} viewer="lender" />
                ) : (
                  <AvailabilityStatus status="available" />
                )}
              </span>
              <Icon name="chev" className="chev" />
            </Link>
          );
        })}
      </div>
      <div className="pad">{listButton}</div>
    </>
  );
}

type Listing = FunctionReturnType<typeof api.loans.myListingsWithLoans>[number];

/** Who has the tool, who's next, or how many requests are waiting. */
function listingLine({ currentLoan: loan, pendingCount }: Listing): string {
  if (loan?.status === "picked_up") return `With ${loan.borrowerFirstName}`;
  if (loan) return `${loan.borrowerFirstName} from ${formatDay(loan.start)}`;
  if (pendingCount > 0) return `${plural(pendingCount, "request")} waiting`;
  return "No requests";
}

// ---------- loan detail ----------

const STEPS = [
  { status: "requested", label: "Requested", event: "loan_requested" },
  { status: "approved", label: "Approved", event: "loan_approved" },
  { status: "picked_up", label: "Picked up", event: "loan_picked_up" },
  { status: "returned", label: "Returned", event: "loan_returned" },
] as const;

export function LoanDetailView() {
  const loanId = useParams<{ loanId: string }>().loanId as Id<"loans">;
  return (
    <AppShell title="Loan" backHref="/my/incoming" hasDock>
      <LoanDetail loanId={loanId} />
    </AppShell>
  );
}

function LoanDetail({ loanId }: { loanId: Id<"loans"> }) {
  const loan = useQuery(api.loans.getLoan, { loanId });
  if (loan === undefined) return <ListSkeleton rows={2} />;
  if (loan === null) {
    return (
      <Empty icon="alert" title="This loan isn't yours to see">
        Only the lender and the borrower can open a loan.
      </Empty>
    );
  }

  const isLender = loan.role === "lender";
  const other = isLender ? loan.borrowerFirstName : loan.lenderFirstName;
  const reached = STEPS.findIndex((s) => s.status === loan.status);
  const stepDate = (event: string) => loan.history.find((h) => h.type === event)?.at;
  const closed = isClosed(loan.status);

  return (
    <>
      <section className="pad" style={{ display: "grid", gap: 16 }}>
        <div className="who">
          <span className="thumb">
            <ToolImage category={loan.toolCategory} photoUrl={loan.toolPhotoUrl} />
          </span>
          <span className="t">
            <Link href={`/tools/${loan.toolId}`} style={{ textDecoration: "none" }}>
              <b style={{ fontSize: 17 }}>{loan.toolName}</b>
            </Link>
            <span className="small muted">
              {isLender ? `Lent to ${other}` : `Borrowed from ${other}`}
            </span>
          </span>
          <span style={{ marginLeft: "auto" }}>
            <LoanBadge loan={loan} viewer={loan.role} />
          </span>
        </div>

        {closed ? (
          <div className="alert info">
            <Icon name="x" />
            <span className="t">
              <b>{loan.status === "declined" ? "Declined" : "Cancelled"}</b>
              {closedReason(loan) && <span>{closedReason(loan)}</span>}
            </span>
          </div>
        ) : (
          <ol className="steps" aria-label="Loan progress" style={{ listStyle: "none", margin: 0 }}>
            {STEPS.map((step, i) => {
              const at = stepDate(step.event);
              const state =
                i < reached || loan.status === "returned" ? "done" : i === reached ? "now" : "";
              return (
                <li
                  key={step.status}
                  className={`step ${state}`}
                  aria-current={state === "now" ? "step" : undefined}
                >
                  <span className="c">{state === "done" && <Icon name="check" />}</span>
                  <b>{step.label}</b>
                  <span className="tnum">
                    {
                      at
                        ? formatStampDay(at)
                        : step.status === "returned"
                          ? `Due ${formatDay(loan.end)}`
                          : "\u00a0" /* keeps every step the same height */
                    }
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        <dl className="kv tnum">
          <dt>Dates</dt>
          <dd>{formatRange(loan.start, loan.end)}</dd>
          {loan.status === "picked_up" && (
            <>
              <dt>Due back</dt>
              <dd style={loan.isOverdue ? { color: "var(--danger)" } : undefined}>
                {formatDay(loan.end)}
                {loan.isOverdue && `, ${plural(daysLate(loan.end), "day")} ago`}
              </dd>
            </>
          )}
        </dl>

        {loan.note && (
          <div className="note">
            <span className="lbl">
              {loan.borrowerFirstName}&apos;s note · only you two can see it
            </span>
            {loan.note}
          </div>
        )}
      </section>
      <ActivityFeed loanId={loan._id} />
      <LoanActions loan={loan} />
    </>
  );
}

type DetailLoan = NonNullable<FunctionReturnType<typeof api.loans.getLoan>>;

/** Only the moves the transition table allows for this side of the loan (R11). */
function LoanActions({ loan }: { loan: DetailLoan }) {
  const mutations = {
    approve: useMutation(api.loans.approve),
    decline: useMutation(api.loans.decline),
    cancel: useMutation(api.loans.cancel),
    pick_up: useMutation(api.loans.markPickedUp),
    return: useMutation(api.loans.markReturned),
  } satisfies Record<LoanAction, unknown>;
  const toast = useToast();
  const { run, busy, error } = useRun();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const isLender = loan.role === "lender";
  const other = isLender ? loan.borrowerFirstName : loan.lenderFirstName;

  const act = (action: LoanAction, done: string) =>
    run(
      () => mutations[action]({ loanId: loan._id }),
      () => toast(done),
    );

  const button = (action: LoanAction, label: string, done: string, primary = false) => (
    <button
      className={`btn ${primary ? "btn-primary" : "btn-secondary"} btn-block`}
      disabled={busy}
      onClick={() => act(action, done)}
    >
      {label}
    </button>
  );

  let buttons: ReactNode = null;
  if (loan.status === "requested") {
    buttons = isLender ? (
      <div className="btn-row" style={{ width: "100%" }}>
        {button("decline", "Decline", `Declined. ${other} will be told.`)}
        {button("approve", "Approve", `Approved. ${other} will be told.`, true)}
      </div>
    ) : (
      button("cancel", "Cancel request", "Request cancelled.")
    );
  } else if (loan.status === "approved") {
    buttons = (
      <div className={isLender ? "btn-row" : undefined} style={{ width: "100%" }}>
        <button className="btn btn-danger btn-block" onClick={() => setConfirmCancel(true)}>
          Cancel loan
        </button>
        {isLender && button("pick_up", "Mark picked up", "Marked as picked up.", true)}
      </div>
    );
  } else if (loan.status === "picked_up" && isLender) {
    buttons = button("return", "Mark as returned", "Marked as returned. Thanks for lending!", true);
  } else if (loan.status === "picked_up") {
    buttons = (
      <span className="t">
        <b>Return it to {other}</b>
        by {formatDay(loan.end)}
      </span>
    );
  }

  return (
    <>
      {error && (
        <div className="pad">
          <ErrorAlert title="That didn't work" message={error} />
        </div>
      )}
      {buttons && <div className="dock">{buttons}</div>}
      <ConfirmSheet
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel this loan?"
        body={`The ${loan.toolName} goes back to being free for ${formatRange(loan.start, loan.end)}, and ${other} is told.`}
        confirmLabel="Cancel loan"
        danger
        onConfirm={() =>
          mutations.cancel({ loanId: loan._id }).then(() => toast("Loan cancelled."))
        }
      />
    </>
  );
}
