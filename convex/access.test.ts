import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { claims, newTest } from "./testing.helpers";

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "priya@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { data?: { code?: string } }).data?.code;
  }
  return undefined;
}

describe("access layer (R3, KTD3)", () => {
  test("an unauthenticated call to a member function is rejected", async () => {
    const t = newTest();
    expect(await errorCode(t.query(api.users.me, {}))).toBe("UNAUTHENTICATED");
  });

  test("an identity without a membership is rejected", async () => {
    const t = newTest();
    const ana = t.withIdentity(claims("ana"));
    expect(await errorCode(ana.query(api.users.me, {}))).toBe("NOT_A_MEMBER");
  });

  test("a synced member can call member functions", async () => {
    const t = newTest();
    const ana = t.withIdentity(claims("ana"));
    await ana.mutation(api.users.syncMe, {});
    expect(await ana.query(api.users.me, {})).toMatchObject({ firstName: "Ana", role: "user" });
  });

  test("a user calling admin functions is rejected", async () => {
    const t = newTest();
    const ana = t.withIdentity(claims("ana"));
    const { userId } = await ana.mutation(api.users.syncMe, {});
    expect(await errorCode(ana.query(api.admin.listMembers, {}))).toBe("FORBIDDEN");
    expect(
      await errorCode(ana.mutation(api.admin.setTrustedLender, { userId, trusted: true })),
    ).toBe("FORBIDDEN");
  });

  test("an admin removed from the allow-list is rejected before any re-sync", async () => {
    const t = newTest();
    const priya = t.withIdentity(claims("priya"));
    const { userId, role } = await priya.mutation(api.users.syncMe, {});
    expect(role).toBe("admin");
    await priya.mutation(api.admin.setTrustedLender, { userId, trusted: true });
    expect(await priya.query(api.admin.listMembers, {})).toHaveLength(1);

    vi.stubEnv("ADMIN_EMAILS", "");
    expect(await errorCode(priya.query(api.admin.listMembers, {}))).toBe("FORBIDDEN");
    expect(
      await errorCode(priya.mutation(api.admin.setTrustedLender, { userId, trusted: false })),
    ).toBe("FORBIDDEN");
  });

  test("setting Trusted Lender records an audit event once", async () => {
    const t = newTest();
    const priya = t.withIdentity(claims("priya"));
    const ana = t.withIdentity(claims("ana"));
    await priya.mutation(api.users.syncMe, {});
    const { userId } = await ana.mutation(api.users.syncMe, {});
    await priya.mutation(api.admin.setTrustedLender, { userId, trusted: true });
    await priya.mutation(api.admin.setTrustedLender, { userId, trusted: true });
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.filter((e) => e.type === "trusted_lender_set")).toHaveLength(1);
    expect(await ana.query(api.users.me, {})).toMatchObject({ trustedLender: true });
  });
});
