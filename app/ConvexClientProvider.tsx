"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient, useConvexAuth, useMutation } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import type { FunctionReturnType } from "convex/server";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/convex/_generated/api";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

export type Me = FunctionReturnType<typeof api.users.syncMe>;

export type MeState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; me: Me };

const MeContext = createContext<MeState>({ status: "loading" });

/**
 * Runs `users.syncMe` once Clerk and Convex agree the user is signed in
 * (KTD4). Member views read `useMe()` and mount only when it is "ready", so no
 * member query runs before the membership exists.
 */
function MeProvider({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { userId } = useAuth();
  const syncMe = useMutation(api.users.syncMe);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; me?: Me; failed?: boolean } | null>(null);
  const key = `${userId ?? ""}:${attempt}`;

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    let cancelled = false;
    syncMe().then(
      (me) => !cancelled && setResult({ key, me }),
      () => !cancelled && setResult({ key, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [isLoading, isAuthenticated, key, syncMe]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const state = useMemo<MeState>(() => {
    if (isLoading) return { status: "loading" };
    if (!isAuthenticated) return { status: "signed-out" };
    if (!result || result.key !== key) return { status: "loading" };
    if (result.failed || !result.me) return { status: "error", retry };
    return { status: "ready", me: result.me };
  }, [isLoading, isAuthenticated, result, key, retry]);

  return <MeContext.Provider value={state}>{children}</MeContext.Provider>;
}

export function useMe(): MeState {
  return useContext(MeContext);
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <MeProvider>{children}</MeProvider>
    </ConvexProviderWithClerk>
  );
}
