"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { OPEN_STATUSES } from "@/convex/lib/loanRules";
import { AppShell, useMember } from "./AppShell";
import { Empty, ListSkeleton, LoanRow, SectionHeader } from "./bits";
import { Icon } from "./Icon";
import { RequestCard } from "./RequestCard";

export function HomeView() {
  return (
    <AppShell>
      <Home />
    </AppShell>
  );
}

/** What needs the member now, what they've lent out, and what they're borrowing. */
function Home() {
  const me = useMember();
  const incoming = useQuery(api.loans.incomingRequests);
  const mine = useQuery(api.loans.myRequests);
  if (!incoming || !mine) return <ListSkeleton />;

  const needsYou = incoming.filter((l) => l.status === "requested");
  const out = incoming.filter((l) => l.status === "approved" || l.status === "picked_up");
  const borrowing = mine.filter((l) => OPEN_STATUSES.includes(l.status));

  if (needsYou.length + out.length + borrowing.length === 0) {
    return (
      <Empty
        icon="hand"
        title={`Welcome to LendLoop, ${me.firstName}`}
        actions={
          <>
            <Link className="btn btn-primary" href="/tools">
              Browse tools
            </Link>
            <Link className="btn btn-secondary" href="/tools/new">
              <Icon name="plus" />
              List a tool
            </Link>
          </>
        }
      >
        Requests and loans that need you will show up here. Start by finding something to borrow, or
        list a tool you&apos;re happy to lend.
      </Empty>
    );
  }

  return (
    <>
      {needsYou.length > 0 && (
        <>
          <SectionHeader title="Needs you" count={needsYou.length} />
          {needsYou.map((loan) => (
            <RequestCard key={loan._id} loan={loan} />
          ))}
        </>
      )}
      {out.length > 0 && (
        <>
          <SectionHeader title="Your tools that are out" count={out.length} />
          <div className="list">
            {out.map((loan) => (
              <LoanRow key={loan._id} loan={loan} viewer="lender" />
            ))}
          </div>
        </>
      )}
      {borrowing.length > 0 && (
        <>
          <SectionHeader title="You're borrowing" count={borrowing.length} />
          <div className="list">
            {borrowing.map((loan) => (
              <LoanRow key={loan._id} loan={loan} viewer="borrower" />
            ))}
          </div>
        </>
      )}
    </>
  );
}
