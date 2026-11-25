import Link from "next/link";
import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/convex/lib/categories";
import { daysLate, formatRange, plural } from "./format";
import { Icon, type IconName } from "./Icon";
import { ToolImage } from "./ToolImage";

export type LoanView = FunctionReturnType<typeof api.loans.myRequests>[number];
export type ToolView = FunctionReturnType<typeof api.tools.listTools>[number];

/** Every loan status as words plus a tinted pill (The Status Has Words Rule). */
export function LoanBadge({
  loan,
  viewer,
}: {
  loan: Pick<LoanView, "status" | "isOverdue" | "end" | "lenderFirstName">;
  viewer: "lender" | "borrower";
}) {
  switch (loan.status) {
    case "requested":
      return viewer === "lender" ? (
        <span className="badge b-wait">Needs reply</span>
      ) : (
        <span className="badge b-wait">Waiting for {loan.lenderFirstName}</span>
      );
    case "approved":
      return <span className="badge b-approved">Approved</span>;
    case "picked_up":
      if (loan.isOverdue) {
        return <span className="badge b-late">Overdue {plural(daysLate(loan.end), "day")}</span>;
      }
      return <span className="badge">Picked up</span>;
    case "returned":
      return <span className="badge b-done">Returned</span>;
    case "declined":
      return <span className="badge b-done">Declined</span>;
    case "cancelled":
      return <span className="badge b-done">Cancelled</span>;
  }
}

/** Why a declined or cancelled loan ended, when it wasn't a plain decline. */
export function closedReason(loan: LoanView): string | null {
  switch (loan.closedBy) {
    case "loan_auto_declined":
      return `${loan.lenderFirstName} lent it to someone else for those days`;
    case "tool_deleted":
      return `${loan.lenderFirstName} deleted the listing`;
    case "tool_removed_by_admin":
      return "An admin removed the listing";
    default:
      return null;
  }
}

/** One loan in a list; `viewer` decides whose name leads. */
export function LoanRow({ loan, viewer }: { loan: LoanView; viewer: "lender" | "borrower" }) {
  const title =
    viewer === "lender"
      ? `${loan.borrowerFirstName} · ${loan.toolName}`
      : `${loan.toolName} · ${loan.lenderFirstName}`;
  return (
    <Link className="row" href={`/loans/${loan._id}`}>
      <span className="thumb">
        <ToolImage category={loan.toolCategory} photoUrl={loan.toolPhotoUrl} />
      </span>
      <span className="t">
        <b>{title}</b>
        <span className="tnum">{closedReason(loan) ?? formatRange(loan.start, loan.end)}</span>
      </span>
      <span className="end">
        <LoanBadge loan={loan} viewer={viewer} />
      </span>
      <Icon name="chev" className="chev" />
    </Link>
  );
}

export function ToolCard({ tool }: { tool: ToolView }) {
  return (
    <Link className="card" href={`/tools/${tool._id}`}>
      <span className="tile">
        {tool.ownerTrusted && <TrustedBadge />}
        <ToolImage category={tool.category} photoUrl={tool.photoUrl} />
      </span>
      <span className="name">{tool.name}</span>
      <span className="meta">
        {tool.isMine ? "You" : tool.ownerFirstName} · {CATEGORY_LABELS[tool.category]}
      </span>
      <AvailabilityStatus status={tool.status} />
    </Link>
  );
}

export function TrustedBadge({ label = "Trusted" }: { label?: string }) {
  return (
    <span className="badge">
      <Icon name="trust" />
      {label}
    </span>
  );
}

export function AvailabilityStatus({ status }: { status: "available" | "on_loan" }) {
  return status === "available" ? (
    <span className="status avail">Available</span>
  ) : (
    <span className="status">On loan</span>
  );
}

export function SectionHeader({ title, count }: { title: string; count?: number }) {
  return (
    <div className="sec-h">
      <h2>{title}</h2>
      {count !== undefined && <span className="count tnum">{count}</span>}
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  actions,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="ic">
        <Icon name={icon} />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="btns">{actions}</div>}
    </div>
  );
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div className="row" key={i}>
          <span className="sk" style={{ width: 48, height: 48, borderRadius: 10 }} />
          <span className="t">
            <span className="sk" style={{ height: 14, width: "60%" }} />
            <span className="sk" style={{ height: 12, width: "35%", marginTop: 6 }} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function GridSkeleton() {
  return (
    <div className="grid" aria-busy="true" aria-label="Loading">
      {Array.from({ length: 4 }, (_, i) => (
        <div className="card" key={i}>
          <span className="sk tile" />
          <span className="sk" style={{ height: 14, width: "75%" }} />
          <span className="sk" style={{ height: 12, width: "50%", marginTop: 6 }} />
        </div>
      ))}
    </div>
  );
}

export function ErrorAlert({ title, message }: { title: string; message?: string }) {
  return (
    <div className="alert bad" role="alert">
      <Icon name="alert" />
      <span className="t">
        <b>{title}</b>
        {message && <span>{message}</span>}
      </span>
    </div>
  );
}
