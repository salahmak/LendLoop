"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/convex/lib/categories";
import { AppShell } from "./AppShell";
import { Empty, GridSkeleton, ToolCard } from "./bits";
import { plural } from "./format";
import { Icon } from "./Icon";

export function BrowseView() {
  return (
    <AppShell
      actions={
        <Link className="iconbtn" href="/tools/new" aria-label="List a tool">
          <Icon name="plus" />
        </Link>
      }
    >
      <Browse />
    </AppShell>
  );
}

/** All tools in the neighborhood, filtered by category and trusted lenders (R6). */
function Browse() {
  const [category, setCategory] = useState<Category | undefined>();
  const [trustedOnly, setTrustedOnly] = useState(false);
  const [search, setSearch] = useState("");
  const tools = useQuery(api.tools.listTools, { category, trustedOnly });

  const term = search.trim().toLowerCase();
  const shown = tools?.filter((t) => t.name.toLowerCase().includes(term));
  const available = shown?.filter((t) => t.status === "available").length ?? 0;

  return (
    <>
      <label className="search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Search drills, tents, mixers…"
          aria-label="Search tools"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="chips" role="group" aria-label="Category">
        <button className="chip" aria-pressed={!category} onClick={() => setCategory(undefined)}>
          All
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c}
            className="chip"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {CATEGORY_LABELS[c]}
          </button>
        ))}
      </div>
      <div className="filter-row">
        <span className="small muted tnum" aria-live="polite">
          {shown ? `${plural(shown.length, "tool")} · ${available} available` : " "}
        </span>
        <label className="switch-label">
          Trusted lenders only
          <span className="switch">
            <input
              type="checkbox"
              checked={trustedOnly}
              onChange={(e) => setTrustedOnly(e.target.checked)}
            />
            <span />
          </span>
        </label>
      </div>

      {!shown ? (
        <GridSkeleton />
      ) : shown.length > 0 ? (
        <div className="grid">
          {shown.map((tool) => (
            <ToolCard key={tool._id} tool={tool} />
          ))}
        </div>
      ) : category || trustedOnly || term ? (
        <Empty
          icon="search"
          title="No tools match"
          actions={
            <button
              className="btn btn-secondary"
              onClick={() => {
                setCategory(undefined);
                setTrustedOnly(false);
                setSearch("");
              }}
            >
              Clear filters
            </button>
          }
        >
          Try another category, or show all lenders.
        </Empty>
      ) : (
        <Empty
          icon="grid"
          title="No tools listed yet"
          actions={
            <Link className="btn btn-primary" href="/tools/new">
              List a tool
            </Link>
          }
        >
          Be the first to lend something to your neighbors.
        </Empty>
      )}
    </>
  );
}
