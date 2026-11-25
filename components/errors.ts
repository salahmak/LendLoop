import { ConvexError } from "convex/values";
import type { AppErrorCode, AppErrorData } from "@/convex/lib/errors";

const DEFAULTS: Record<AppErrorCode, string> = {
  UNAUTHENTICATED: "Your session ended. Sign in again to continue.",
  NOT_A_MEMBER: "Your membership isn't ready yet. Reload the page to try again.",
  FORBIDDEN: "You can't do that on this item.",
  NOT_FOUND: "This no longer exists. It may have been deleted.",
  INVALID_INPUT: "Please check what you entered.",
  CONFLICT: "This changed while you were looking. The page now shows the latest.",
};

/** A problem raised in the browser that the user can fix, e.g. an unreadable image. */
export class UserError extends Error {}

/** The stable code and a readable message for any error from a Convex call (KTD15). */
export function describeError(error: unknown): { code?: AppErrorCode; message: string } {
  if (error instanceof UserError) return { message: error.message };
  if (error instanceof ConvexError) {
    const data = error.data as AppErrorData;
    return { code: data.code, message: data.message ?? DEFAULTS[data.code] };
  }
  return { message: "Something went wrong. Check your connection and try again." };
}
