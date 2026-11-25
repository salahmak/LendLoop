import { ConvexError } from "convex/values";

/**
 * Stable error codes the UI maps to messages (KTD15). Functions throw these
 * instead of free text so the client never has to parse error strings.
 */
export type AppErrorCode =
  "UNAUTHENTICATED" | "NOT_A_MEMBER" | "FORBIDDEN" | "NOT_FOUND" | "INVALID_INPUT" | "CONFLICT";

export type AppErrorData = { code: AppErrorCode; message?: string };

export function appError(code: AppErrorCode, message?: string) {
  return new ConvexError<AppErrorData>(message ? { code, message } : { code });
}

/**
 * Error text from outside (n8n, fetch) is stored only after stripping
 * anything URL-shaped, so a webhook URL can never land in the database or
 * the admin UI (KTD11). Capped at 200 characters.
 */
export function cleanMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;
  return message
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[link removed]")
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*/gi, "[link removed]")
    .slice(0, 200);
}
