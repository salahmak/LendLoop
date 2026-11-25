// Shared helpers for convex-test suites (two dots: never deployed).
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";

export function newTest() {
  return convexTest(schema, modules);
}

export type Claims = {
  subject: string;
  email?: string;
  emailVerified?: boolean;
  givenName?: string;
};

export function claims(name: string, overrides: Partial<Claims> = {}): Claims {
  return {
    subject: `user_${name}`,
    email: `${name}@example.com`,
    emailVerified: true,
    givenName: name[0].toUpperCase() + name.slice(1),
    ...overrides,
  };
}

/** The `appError` code a call rejects with, or undefined when it succeeds. */
export async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}
