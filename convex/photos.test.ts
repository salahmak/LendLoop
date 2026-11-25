import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_PHOTO_BYTES } from "./lib/photos";
import { claims, errorCode, newTest } from "./testing.helpers";

beforeEach(() => {
  vi.stubEnv("S3_ENDPOINT", "http://minio:9000");
  vi.stubEnv("S3_PUBLIC_ENDPOINT", "http://localhost:9000");
  vi.stubEnv("S3_BUCKET", "photos");
  vi.stubEnv("S3_ACCESS_KEY_ID", "test-key");
  vi.stubEnv("S3_SECRET_ACCESS_KEY", "test-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const drill = {
  name: "Drill",
  category: "power_tools" as const,
  condition: "Good",
  description: "Two batteries.",
};

async function setup() {
  const t = newTest();
  const sam = t.withIdentity(claims("sam"));
  const ana = t.withIdentity(claims("ana"));
  await sam.mutation(api.users.syncMe, {});
  await ana.mutation(api.users.syncMe, {});
  const toolId = await sam.mutation(api.tools.createTool, drill);
  return { t, sam, ana, toolId };
}

/** Runs the full upload handshake as Sam, without the bucket. */
async function upload(sam: Awaited<ReturnType<typeof setup>>["sam"], toolId: Id<"tools">) {
  const { key } = await sam.mutation(api.photos.startUpload, { toolId, size: 1000 });
  await sam.mutation(api.photos.finishUpload, { toolId, key });
  return key;
}

async function scheduled(t: ReturnType<typeof newTest>) {
  return await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
}

describe("uploading a photo", () => {
  test("hands the owner a 5-minute browser URL signed for one JPEG of that size", async () => {
    const { sam, toolId } = await setup();
    const { key, uploadUrl } = await sam.mutation(api.photos.startUpload, { toolId, size: 1234 });
    const url = new URL(uploadUrl);
    expect(key).toMatch(new RegExp(`^tools/${toolId}/[0-9a-f]{24}\\.jpg$`));
    expect(url.host).toBe("localhost:9000");
    expect(url.pathname).toBe(`/photos/${key}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
  });

  test("refuses other members and sizes outside 1 byte to 5 MB", async () => {
    const { sam, ana, toolId } = await setup();
    expect(await errorCode(ana.mutation(api.photos.startUpload, { toolId, size: 10 }))).toBe(
      "FORBIDDEN",
    );
    for (const size of [0, MAX_PHOTO_BYTES + 1, 1.5]) {
      expect(await errorCode(sam.mutation(api.photos.startUpload, { toolId, size }))).toBe(
        "INVALID_INPUT",
      );
    }
  });

  test("only the key handed out last can become the photo", async () => {
    const { sam, toolId } = await setup();
    const { key: first } = await sam.mutation(api.photos.startUpload, { toolId, size: 10 });
    const { key: second } = await sam.mutation(api.photos.startUpload, { toolId, size: 10 });
    expect(await errorCode(sam.mutation(api.photos.finishUpload, { toolId, key: first }))).toBe(
      "INVALID_INPUT",
    );
    expect(
      await errorCode(
        sam.mutation(api.photos.finishUpload, { toolId, key: `tools/${toolId}/other.jpg` }),
      ),
    ).toBe("INVALID_INPUT");
    await sam.mutation(api.photos.finishUpload, { toolId, key: second });
    const tool = await sam.query(api.tools.getTool, { toolId });
    expect(tool?.photoUrl).toMatch(new RegExp(`^/photos/${toolId}\\?v=[0-9a-f]{24}$`));
    expect(second).toContain(tool!.photoUrl!.split("v=")[1]);
  });

  test("schedules a check of the new object and the deletion of the replaced one", async () => {
    const { t, sam, toolId } = await setup();
    const first = await upload(sam, toolId);
    const second = await upload(sam, toolId);
    const checks = (await scheduled(t)).filter((f) => f.name === "photos:checkUpload");
    expect(checks.map((f) => f.args[0])).toEqual([
      { toolId, key: first },
      { toolId, key: second, replacedKey: first },
    ]);
  });
});

describe("who sees a photo (opt-out)", () => {
  test("anyone, including the public page, until the owner opts out", async () => {
    const { t, sam, toolId } = await setup();
    await upload(sam, toolId);
    const [listed] = await t.query(api.tools.publicAvailableTools, {});
    expect(listed.photoUrl).toMatch(`/photos/${toolId}?v=`);

    const link = await t.action(api.photos.signedPhotoUrl, { toolId });
    const url = new URL(link!);
    expect(url.host).toBe("localhost:9000");
    expect(Number(url.searchParams.get("X-Amz-Expires"))).toBe(600);
    expect(url.searchParams.get("response-cache-control")).toBe("private, max-age=300");
  });

  test("members only after opting out", async () => {
    const { t, sam, ana, toolId } = await setup();
    await upload(sam, toolId);
    await sam.mutation(api.photos.setPhotoMembersOnly, { toolId, membersOnly: true });

    const [listed] = await t.query(api.tools.publicAvailableTools, {});
    expect(listed.photoUrl).toBeNull();
    expect(await t.action(api.photos.signedPhotoUrl, { toolId })).toBeNull();
    expect(await ana.action(api.photos.signedPhotoUrl, { toolId })).toMatch(
      /^http:\/\/localhost:9000\//,
    );
  });

  test("only the owner can change the setting or remove the photo", async () => {
    const { ana, sam, toolId } = await setup();
    await upload(sam, toolId);
    expect(
      await errorCode(ana.mutation(api.photos.setPhotoMembersOnly, { toolId, membersOnly: true })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(ana.mutation(api.photos.removePhoto, { toolId }))).toBe("FORBIDDEN");
  });

  test("no link for a tool without a photo, a bogus id, or a deleted tool", async () => {
    const { t, sam, toolId } = await setup();
    expect(await t.action(api.photos.signedPhotoUrl, { toolId })).toBeNull();
    expect(await t.action(api.photos.signedPhotoUrl, { toolId: "not-an-id" })).toBeNull();
    await upload(sam, toolId);
    await sam.mutation(api.tools.deleteTool, { toolId });
    expect(await t.action(api.photos.signedPhotoUrl, { toolId })).toBeNull();
  });
});

describe("removing a photo", () => {
  test("removing it or deleting the listing unlinks it and deletes the object", async () => {
    const { t, sam, toolId } = await setup();
    const first = await upload(sam, toolId);
    await sam.mutation(api.photos.removePhoto, { toolId });
    expect((await sam.query(api.tools.getTool, { toolId }))?.photoUrl).toBeNull();

    const second = await upload(sam, toolId);
    await sam.mutation(api.tools.deleteTool, { toolId });
    const deletes = (await scheduled(t)).filter((f) => f.name === "photos:deleteObject");
    expect(deletes.map((f) => f.args[0])).toEqual([{ key: first }, { key: second }]);
  });
});
