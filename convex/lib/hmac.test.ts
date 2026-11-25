import { describe, expect, test } from "vitest";
import { sign, verify } from "./hmac";

const parts = {
  timestamp: "1700000000",
  method: "POST",
  path: "/webhook/lendloop-events",
  body: '{"a":1}',
};
// Computed independently with Node: createHmac("sha256", "test-secret")
//   .update('1700000000.POST./webhook/lendloop-events.{"a":1}').digest("hex")
const VECTOR = "v1=a17f09fd2d32c3d5cffd1b5340692d9f2b7bc440046d07059ac247c878b73388";

describe("request signing (KTD8)", () => {
  test("matches the known test vector", async () => {
    expect(await sign("test-secret", parts)).toBe(VECTOR);
  });

  test("verifies a fresh, untampered request", async () => {
    expect(await verify("test-secret", parts, VECTOR, 1700000060)).toBe(true);
  });

  test("rejects a tampered body, a wrong secret, or a stale timestamp", async () => {
    expect(await verify("test-secret", { ...parts, body: '{"a":2}' }, VECTOR, 1700000060)).toBe(
      false,
    );
    expect(await verify("wrong-secret", parts, VECTOR, 1700000060)).toBe(false);
    expect(await verify("test-secret", parts, VECTOR, 1700000000 + 301)).toBe(false);
    expect(await verify("test-secret", parts, "v1=zz", 1700000060)).toBe(false);
  });
});
