import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { newTest } from "./testing.helpers";

beforeEach(() => {
  vi.stubEnv("DEMO_MODE", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const photoKeys = (t: ReturnType<typeof newTest>) =>
  t.run(async (ctx) => {
    const tools = await ctx.db.query("tools").collect();
    return Object.fromEntries(tools.map((tool) => [tool.name, tool.photoKey]));
  });

describe("seed photos", () => {
  test("links each demo tool to its illustration, once", async () => {
    const t = newTest();
    expect(await t.mutation(internal.seed.linkPhotos, {})).toBe("not seeded");
    await t.mutation(internal.seed.run, {});
    expect(await t.mutation(internal.seed.linkPhotos, {})).toBe("linked");

    const keys = await photoKeys(t);
    expect(Object.keys(keys)).toHaveLength(8);
    expect(keys["Cordless drill 18V"]).toBe("seed/drill.jpg");
    expect(keys["Socket set"]).toBe("seed/sockets.jpg");

    // An owner removed the drill's photo: the next start-up does not bring it back.
    await t.run(async (ctx) => {
      const drill = (await ctx.db.query("tools").collect()).find((x) => x.photoKey === "seed/drill.jpg")!;
      await ctx.db.patch(drill._id, { photoKey: undefined });
    });
    expect(await t.mutation(internal.seed.linkPhotos, {})).toBe("already linked");
    expect((await photoKeys(t))["Cordless drill 18V"]).toBeUndefined();
  });

  test("does nothing outside demo mode", async () => {
    vi.stubEnv("DEMO_MODE", "false");
    expect(await newTest().mutation(internal.seed.linkPhotos, {})).toBe("demo mode off");
  });
});
