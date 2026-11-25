import { Show, SignInButton } from "@clerk/nextjs";
import { fetchQuery } from "convex/nextjs";
import { connection } from "next/server";
import { Suspense } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/convex/lib/categories";
import { GridSkeleton } from "@/components/bits";
import { HomeView } from "@/components/HomeView";
import { ToolImage } from "@/components/ToolImage";
import { plural } from "@/components/format";

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Show when="signed-out">
        <Landing />
      </Show>
      <Show when="signed-in">
        <HomeView />
      </Show>
    </Suspense>
  );
}

/** The public page (R1): name, tagline, available tools, one way in. */
function Landing() {
  return (
    <div className="page content" style={{ paddingBottom: 32, maxWidth: 960 }}>
      <header className="appbar plain">
        <span className="wordmark">LendLoop</span>
        <SignInButton>
          <button className="btn btn-quiet btn-sm">Sign in</button>
        </SignInButton>
      </header>
      <section
        className="pad"
        style={{ display: "grid", gap: 14, paddingBlock: 28, maxWidth: 560 }}
      >
        <h1 className="hero-title">Borrow what you need. Lend what you don&apos;t.</h1>
        <p className="muted">
          A tool-lending board for your neighborhood. Members list the tools they&apos;re happy to
          lend, and borrow from each other for a few days at a time.
        </p>
        <SignInButton>
          <button className="btn btn-primary btn-block" style={{ marginTop: 6 }}>
            Sign in to lend or borrow
          </button>
        </SignInButton>
      </section>
      <hr className="hr" />
      <Suspense fallback={<GridSkeleton />}>
        <PublicTools />
      </Suspense>
      <p className="small muted pad">Owner names and booked dates are shown to members only.</p>
    </div>
  );
}

/** Rendered on the server from the container-network Convex URL (KTD15). */
async function PublicTools() {
  // Always fresh, never prerendered: the list changes as tools are lent.
  await connection();
  let tools;
  try {
    tools = await fetchQuery(
      api.tools.publicAvailableTools,
      {},
      { url: process.env.CONVEX_INTERNAL_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL },
    );
  } catch {
    return <p className="pad muted">The tool list is unavailable right now. Try again soon.</p>;
  }

  return (
    <>
      <div className="sec-h">
        <h2>Available now</h2>
        <span className="count tnum">{plural(tools.length, "tool")}</span>
      </div>
      {tools.length === 0 ? (
        <p className="pad muted">Nothing is listed yet. Sign in and be the first to lend a tool.</p>
      ) : (
        <ul className="grid" style={{ listStyle: "none", margin: 0 }}>
          {tools.map((tool, i) => (
            <li className="card" key={i}>
              <span className="tile">
                <ToolImage category={tool.category} photoUrl={tool.photoUrl} />
              </span>
              <span className="name">{tool.name}</span>
              <span className="meta">{CATEGORY_LABELS[tool.category]}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
