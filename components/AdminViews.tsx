"use client";

import { useMutation, usePaginatedQuery, useQuery, type PaginationStatus } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import type { EventType } from "@/convex/lib/events";
import { CHANNEL_NAME, type DeliveryErrorCode } from "@/convex/lib/payload";
import { AppShell, useMember } from "./AppShell";
import { Empty, ErrorAlert, ListSkeleton, LoanBadge } from "./bits";
import { formatRange, formatStamp, plural } from "./format";
import { Icon, type IconName } from "./Icon";
import { ToolImage } from "./ToolImage";
import { useRun } from "./useRun";

const PAGE_SIZE = 50;

const TABS = [
  { href: "/admin/loans", label: "All loans" },
  { href: "/admin/failed", label: "Failed" },
  { href: "/admin/audit", label: "Audit log" },
  { href: "/admin/members", label: "Members" },
];

/** The admin frame: section tabs, or a plain "not for you" for everyone else. */
function AdminPage({ children }: { children: ReactNode }) {
  return (
    <AppShell title="Admin">
      <AdminOnly>{children}</AdminOnly>
    </AppShell>
  );
}

function AdminOnly({ children }: { children: ReactNode }) {
  const me = useMember();
  if (me.role !== "admin") {
    return (
      <Empty icon="shield" title="This page is for neighborhood admins">
        Ask an admin if you think you should have access.
      </Empty>
    );
  }
  return (
    <>
      <AdminTabs />
      {children}
    </>
  );
}

function AdminTabs() {
  const path = usePathname();
  const failed = useQuery(api.admin.failedDeliveries);
  return (
    <nav className="tabs-line" aria-label="Admin sections">
      {TABS.map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={path === tab.href ? "page" : undefined}>
          {tab.label}
          {tab.href === "/admin/failed" && failed && failed.length > 0 && (
            <span className="n" aria-label={`${failed.length} failed`}>
              {failed.length}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

function Intro({ children }: { children: ReactNode }) {
  return (
    <div className="admin-intro">
      <p className="small muted">{children}</p>
    </div>
  );
}

function LoadMore({
  status,
  loadMore,
}: {
  status: PaginationStatus;
  loadMore: (n: number) => void;
}) {
  if (status !== "CanLoadMore" && status !== "LoadingMore") return null;
  return (
    <div className="pad">
      <button
        className="btn btn-secondary btn-block"
        disabled={status === "LoadingMore"}
        onClick={() => loadMore(PAGE_SIZE)}
      >
        Load older entries
      </button>
    </div>
  );
}

export function AllLoansView() {
  return (
    <AdminPage>
      <AllLoans />
    </AdminPage>
  );
}

function AllLoans() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.allLoans,
    {},
    { initialNumItems: PAGE_SIZE },
  );
  return (
    <>
      <Intro>Every loan in the neighborhood, newest first.</Intro>
      {status === "LoadingFirstPage" ? (
        <ListSkeleton />
      ) : results.length === 0 ? (
        <Empty icon="swap" title="No loans yet" />
      ) : (
        <div className="list">
          {results.map((loan) => (
            <div key={loan._id} className="row">
              <span className="thumb">
                <ToolImage category={loan.toolCategory} photoUrl={loan.toolPhotoUrl} />
              </span>
              <span className="t">
                <b>
                  {loan.toolName} · {loan.lenderFirstName} to {loan.borrowerFirstName}
                </b>
                <span className="tnum">{formatRange(loan.start, loan.end)}</span>
              </span>
              <span className="end">
                <LoanBadge loan={loan} viewer="borrower" />
              </span>
            </div>
          ))}
        </div>
      )}
      <LoadMore status={status} loadMore={loadMore} />
    </>
  );
}

type FailedDelivery = FunctionReturnType<typeof api.admin.failedDeliveries>[number];

/** Only events that notify someone can have a failed delivery. */
const EVENT_LABEL: Partial<Record<EventType, string>> = {
  loan_requested: "New request",
  loan_approved: "Request approved",
  loan_declined: "Request declined",
  loan_auto_declined: "Request declined automatically",
  loan_cancelled: "Loan cancelled",
  loan_picked_up: "Picked up",
  loan_returned: "Returned",
  overdue_reminder: "Overdue reminder",
  tool_deleted: "Listing deleted",
  tool_removed_by_admin: "Listing removed",
  test_notification: "Test notification",
};

const WHY: Record<DeliveryErrorCode, string> = {
  CHANNEL_UNREACHABLE: "Couldn't reach the channel",
  CHANNEL_REJECTED: "The channel refused the message",
  INVALID_DESTINATION: "The saved address or webhook couldn't be used",
  TIMEOUT: "No answer after every retry",
  WORKFLOW_FAILED: "The automation stopped with an error",
  UNKNOWN: "Something went wrong while sending",
};

export function FailedView() {
  return (
    <AdminPage>
      <Failed />
    </AdminPage>
  );
}

function Failed() {
  const failed = useQuery(api.admin.failedDeliveries);
  const runs = useQuery(api.admin.workflowFailures);
  return (
    <>
      <Intro>Messages that didn&apos;t reach someone after every automatic retry.</Intro>
      {failed === undefined ? (
        <ListSkeleton />
      ) : failed.length === 0 ? (
        <Empty icon="check" title="Every message got through">
          Failed deliveries will appear here with a Retry button.
        </Empty>
      ) : (
        <ul className="plain-list">
          {failed.map((d) => (
            <FailedRow key={d._id} delivery={d} />
          ))}
        </ul>
      )}

      <div className="sec-h">
        <h2>Automation runs that failed</h2>
      </div>
      {runs === undefined ? (
        <ListSkeleton rows={1} />
      ) : runs.length === 0 ? (
        <Intro>No failed runs.</Intro>
      ) : (
        <div className="list">
          {runs.map((run) => (
            <div key={run._id} className="row top">
              <span className="thumb">
                <Icon name="flow" />
              </span>
              <span className="t">
                <b>{run.workflowName}</b>
                <span className="tnum">
                  {formatStamp(run.at)} · run {run.executionId}
                </span>
                <span className="code">
                  {run.code}
                  {run.message && ` · ${run.message}`}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** One failed delivery; on a successful retry it leaves the list by itself. */
function FailedRow({ delivery: d }: { delivery: FailedDelivery }) {
  const retry = useMutation(api.outbox.retryDelivery);
  const { run, busy, error } = useRun();
  const what = [(d.type && EVENT_LABEL[d.type]) || "Notification", d.toolName].filter(Boolean);
  return (
    <li className="fail">
      <div className="top">
        <span className="t">
          <b>{what.join(" · ")}</b>
          <span className="small muted">
            To {d.recipientFirstName} by {CHANNEL_NAME[d.channel]}
          </span>
        </span>
        <span className="badge b-late">
          {d.attempt} {d.attempt === 1 ? "try" : "tries"}
        </span>
      </div>
      <div className="why">
        <Icon name="alert" />
        <span>
          {WHY[d.errorCode ?? "UNKNOWN"]} <span className="code">{d.errorCode ?? "UNKNOWN"}</span>
        </span>
      </div>
      {error && <ErrorAlert title="Retry didn't start" message={error} />}
      <div className="foot">
        <span className="tnum">{formatStamp(d.failedAt)}</span>
        <button
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void run(() => retry({ deliveryId: d._id }))}
        >
          <Icon name="retry" />
          {busy ? "Retrying…" : "Retry"}
        </button>
      </div>
    </li>
  );
}

export function AuditView() {
  return (
    <AdminPage>
      <Audit />
    </AdminPage>
  );
}

function Audit() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.auditLog,
    {},
    { initialNumItems: PAGE_SIZE },
  );
  return (
    <>
      {status === "LoadingFirstPage" ? (
        <ListSkeleton />
      ) : results.length === 0 ? (
        <Empty icon="shield" title="Nothing to audit yet" />
      ) : (
        <ul className="feed" style={{ paddingTop: 8 }}>
          {results.map((e) => (
            <li key={e._id} className="ev">
              <AuditIcon type={e.type} />
              <span className="t">
                {e.text}
                <span className="tnum">
                  {e.detail ? `${e.detail} · ` : ""}
                  {formatStamp(e.at)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <LoadMore status={status} loadMore={loadMore} />
    </>
  );
}

/** Removals in red, new trusted lenders in green, the rest neutral. */
function AuditIcon({ type }: { type: EventType }) {
  let tone = "";
  let icon: IconName = "trust";
  if (type === "tool_removed_by_admin") [tone, icon] = ["bad", "trash"];
  else if (type === "trusted_lender_set") tone = "ok";
  else if (type === "role_granted" || type === "role_revoked") icon = "shield";
  return (
    <span className={`ic ${tone}`}>
      <Icon name={icon} />
    </span>
  );
}

export function MembersView() {
  return (
    <AdminPage>
      <Members />
    </AdminPage>
  );
}

function Members() {
  const members = useQuery(api.admin.listMembers);
  return (
    <>
      <Intro>
        Trusted lenders get a badge on their tools. It doesn&apos;t change what they can do.
      </Intro>
      {members === undefined ? (
        <ListSkeleton />
      ) : (
        <div className="list">
          {members.map((m) => (
            <MemberRow key={m.userId} member={m} />
          ))}
        </div>
      )}
    </>
  );
}

type Member = FunctionReturnType<typeof api.admin.listMembers>[number];

function MemberRow({ member: m }: { member: Member }) {
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const { run, busy, error } = useRun();
  const lends = m.toolCount > 0 ? `Lends ${plural(m.toolCount, "tool")}` : "Borrows only";
  return (
    <label className="row">
      <span className="t">
        <b>{m.firstName}</b>
        <span>{m.role === "admin" ? `Admin · ${lends}` : lends}</span>
        {error && <span className="err-msg">{error}</span>}
      </span>
      <span className="switch">
        <input
          type="checkbox"
          checked={m.trustedLender}
          disabled={busy}
          aria-label={`${m.firstName} is a trusted lender`}
          onChange={(e) => {
            const trusted = e.target.checked;
            void run(() => setTrusted({ userId: m.userId, trusted }));
          }}
        />
        <span />
      </span>
    </label>
  );
}
