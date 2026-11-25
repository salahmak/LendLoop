"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { ActivityItem } from "@/convex/activity";
import { ListSkeleton } from "./bits";
import { formatStamp } from "./format";
import { Icon, type IconName } from "./Icon";

function iconFor(item: ActivityItem): IconName {
  if (item.kind === "event") return "check";
  return item.tone === "bad" ? "alert" : "mail";
}

/** What happened to a loan and which messages went out (R33). */
export function ActivityFeed({ loanId }: { loanId: Id<"loans"> }) {
  const items = useQuery(api.activity.loanActivity, { loanId });
  if (items === undefined) return <ListSkeleton rows={2} />;
  if (!items || items.length === 0) return null;
  return (
    <>
      <hr className="hr" />
      <div className="sec-h">
        <h2>Activity</h2>
      </div>
      <ul className="feed">
        {items.map((item) => (
          <li key={item.key} className="ev">
            <span className={`ic ${item.tone === "neutral" ? "" : item.tone}`}>
              <Icon name={iconFor(item)} />
            </span>
            <span className="t">
              {item.text}
              <span className="tnum">
                {formatStamp(item.at)}
                {item.code && <span className="code"> · {item.code}</span>}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
