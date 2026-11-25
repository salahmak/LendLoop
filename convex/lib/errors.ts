import { ConvexError } from "convex/values";

/**
 * Stable error codes the UI maps to messages (KTD15). Functions throw these
 * instead of free text so the client never has to parse error strings.
 */
export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "NOT_A_MEMBER"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT";

export type AppErrorData = { code: AppErrorCode; message?: string };

export function appError(code: AppErrorCode, message?: string) {
  return new ConvexError<AppErrorData>(message ? { code, message } : { code });
}
