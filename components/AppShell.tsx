"use client";

import { UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Component, createContext, useContext, type ReactNode } from "react";
import { useMe, type Me } from "@/app/ConvexClientProvider";
import { ErrorAlert } from "./bits";
import { describeError } from "./errors";
import { Icon, type IconName } from "./Icon";

const NAV: { href: string; label: string; icon: IconName; match: (path: string) => boolean }[] = [
  { href: "/", label: "Home", icon: "home", match: (p) => p === "/" },
  { href: "/tools", label: "Browse", icon: "grid", match: (p) => p.startsWith("/tools") },
  {
    href: "/my/incoming",
    label: "Loans",
    icon: "swap",
    match: (p) => p.startsWith("/my") || p.startsWith("/loans"),
  },
  { href: "/settings", label: "Settings", icon: "sliders", match: (p) => p === "/settings" },
];

/** Only admins get the fifth tab. */
const ADMIN_NAV: (typeof NAV)[number] = {
  href: "/admin/failed",
  label: "Admin",
  icon: "shield",
  match: (p) => p.startsWith("/admin"),
};

const MemberContext = createContext<Me | null>(null);

/** The signed-in member. Only valid inside <AppShell>, which renders children once synced. */
export function useMember(): Me {
  const me = useContext(MemberContext);
  if (!me) throw new Error("useMember() used outside <AppShell>");
  return me;
}

type ShellProps = {
  /** Shown in the phone app bar; omitted on home and browse, which show the wordmark. */
  title?: string;
  backHref?: string;
  actions?: ReactNode;
  hasDock?: boolean;
  children: ReactNode;
};

/**
 * The signed-in frame: a top bar on laptops, an app bar plus bottom tabs on
 * phones. Children mount only after `users.syncMe` succeeds (KTD4).
 */
export function AppShell({ title, backHref, actions, hasDock, children }: ShellProps) {
  const path = usePathname();
  const state = useMe();
  const nav = state.status === "ready" && state.me.role === "admin" ? [...NAV, ADMIN_NAV] : NAV;

  return (
    <div className={`page${hasDock ? " has-dock" : ""}`}>
      <header className="topnav">
        <Link className="wordmark" href="/">
          LendLoop
        </Link>
        <nav aria-label="Main">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.match(path) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <Link className="btn btn-secondary btn-sm" href="/tools/new">
          <Icon name="plus" />
          List a tool
        </Link>
        <UserButton />
      </header>

      <header className="appbar mobile">
        {backHref ? (
          <Link className="iconbtn back" href={backHref} aria-label="Back">
            <Icon name="back" />
          </Link>
        ) : null}
        {title ? (
          <h1>{title}</h1>
        ) : (
          <Link className="wordmark" href="/">
            LendLoop
          </Link>
        )}
        {actions}
        <UserButton />
      </header>

      <main className="content">
        {state.status === "ready" ? (
          <MemberContext.Provider value={state.me}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </MemberContext.Provider>
        ) : state.status === "error" ? (
          <div className="pad">
            <ErrorAlert
              title="We couldn't load your membership"
              message="Check your connection, then try again."
            />
            <button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={state.retry}>
              Try again
            </button>
          </div>
        ) : (
          <div className="pad stack" aria-busy="true">
            <span className="sk" style={{ height: 20, width: "40%" }} />
            <span className="sk" style={{ height: 120 }} />
          </div>
        )}
      </main>

      {/* Detail screens swap the tab bar for their action dock (DESIGN.md, Layout). */}
      {!hasDock && (
        <nav className="tabbar" aria-label="Main">
          {nav.map((item) => (
            <Link
              key={item.href}
              className="tab"
              href={item.href}
              aria-current={item.match(path) ? "page" : undefined}
            >
              <Icon name={item.icon} />
              {item.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/** Catches errors thrown by queries during render and offers a reload. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="pad">
        <ErrorAlert
          title="This page couldn't load"
          message={describeError(this.state.error).message}
        />
        <button
          className="btn btn-secondary"
          style={{ marginTop: 12 }}
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    );
  }
}
