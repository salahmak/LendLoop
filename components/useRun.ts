"use client";

import { useState } from "react";
import { describeError } from "./errors";

/**
 * Wraps a Convex mutation call for a button: tracks busy state and keeps the
 * readable error. Convex queries are reactive, so after a CONFLICT the page
 * already shows the latest state; the message says why the action failed.
 */
export function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>, onDone?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone?.();
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return { run, busy, error, clearError: () => setError(null) };
}
