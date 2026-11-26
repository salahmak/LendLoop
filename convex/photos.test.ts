import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, photoName } from "./lib/photos";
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

/** Runs the full upload handshake as Sam, without the bucket; returns the photo's name. */
async function upload(sam: Awaited<ReturnType<typeof setup>>["sam"], toolId: Id<"tools">) {
  const { photo } = await sam.mutation(api.photos.startUpload, {
    toolId,
    size: 1000,
    thumbSize: 100,
  });
  await sam.mutation(api.photos.finishUpload, { toolId, photo });
  return photoName(photo);
}

async function scheduled(t: ReturnType<typeof newTest>) {
  return await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
}

const link = (
  caller: { action: Awaited<ReturnType<typeof setup>>["t"]["action"] },
  toolId: string,
  photo: string,
  size: "full" | "thumb" = "full",
) => caller.action(api.photos.signedPhotoUrl, { toolId, photo, size });

describe("uploading a photo", () => {
  test("hands the owner 5-minute browser URLs signed for one JPEG and its thumbnail", async () => {
    const { sam, toolId } = await setup();
    const { photo, uploadUrl, thumbUploadUrl } = await sam.mutation(api.photos.startUpload, {
      toolId,
      size: 1234,
      thumbSize: 120,
    });
    expect(photo).toMatch(new RegExp(`^tools/${toolId}/[0-9a-f]{24}$`));
    const full = new URL(uploadUrl);
    expect(full.host).toBe("localhost:9000");
    expect(full.pathname).toBe(`/photos/${photo}.jpg`);
    expect(full.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(full.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(new URL(thumbUploadUrl).pathname).toBe(`/photos/${photo}-thumb.jpg`);
  });

  test("refuses other members and sizes outside 1 byte to 5 MB", async () => {
    const { sam, ana, toolId } = await setup();
    const sizes = { size: 10, thumbSize: 10 };
    expect(await errorCode(ana.mutation(api.photos.startUpload, { toolId, ...sizes }))).toBe(
      "FORBIDDEN",
    );
    for (const bad of [0, MAX_PHOTO_BYTES + 1, 1.5]) {
      for (const args of [
        { ...sizes, size: bad },
        { ...sizes, thumbSize: bad },
      ]) {
        expect(await errorCode(sam.mutation(api.photos.startUpload, { toolId, ...args }))).toBe(
          "INVALID_INPUT",
        );
      }
    }
  });

  test("only the photo handed out last can be added", async () => {
    const { sam, toolId } = await setup();
    const sizes = { size: 10, thumbSize: 10 };
    const { photo: first } = await sam.mutation(api.photos.startUpload, { toolId, ...sizes });
    const { photo: second } = await sam.mutation(api.photos.startUpload, { toolId, ...sizes });
    for (const photo of [first, `tools/${toolId}/other`]) {
      expect(await errorCode(sam.mutation(api.photos.finishUpload, { toolId, photo }))).toBe(
        "INVALID_INPUT",
      );
    }
    await sam.mutation(api.photos.finishUpload, { toolId, photo: second });
    const tool = await sam.query(api.tools.getTool, { toolId });
    const name = photoName(second);
    expect(tool?.photoUrl).toBe(`/photos/${toolId}?p=${name}&size=thumb`);
    expect(tool?.photos).toEqual([
      {
        id: name,
        isCover: true,
        thumb: `/photos/${toolId}?p=${name}&size=thumb`,
        full: `/photos/${toolId}?p=${name}&size=full`,
      },
    ]);
  });

  test("adds photos in order, up to the limit, and checks each upload arrived", async () => {
    const { t, sam, toolId } = await setup();
    const names = [];
    for (let i = 0; i < MAX_PHOTOS; i++) names.push(await upload(sam, toolId));
    expect((await sam.query(api.tools.getTool, { toolId }))?.photos.map((p) => p.id)).toEqual(
      names,
    );
    expect(
      await errorCode(sam.mutation(api.photos.startUpload, { toolId, size: 10, thumbSize: 10 })),
    ).toBe("INVALID_INPUT");
    const checks = (await scheduled(t)).filter((f) => f.name === "photos:checkUpload");
    expect(checks).toHaveLength(MAX_PHOTOS);
    expect(checks[0].args[0]).toEqual({ toolId, photo: `tools/${toolId}/${names[0]}` });
  });

  test("any photo can become the cover, without changing the order", async () => {
    const { t, sam, toolId } = await setup();
    const first = await upload(sam, toolId);
    const second = await upload(sam, toolId);
    const third = await upload(sam, toolId);
    await sam.mutation(api.photos.setCoverPhoto, { toolId, photo: second });
    const tool = await sam.query(api.tools.getTool, { toolId });
    expect(tool?.photos.map((p) => [p.id, p.isCover])).toEqual([
      [first, false],
      [second, true],
      [third, false],
    ]);
    expect(tool?.photoUrl).toContain(`p=${second}&size=thumb`);
    // The public now sees the new cover, and no longer the first photo.
    expect(await link(t, toolId, second)).not.toBeNull();
    expect(await link(t, toolId, first)).toBeNull();

    // Removing the cover makes the first photo the cover again.
    await sam.mutation(api.photos.removePhoto, { toolId, photo: second });
    const after = await sam.query(api.tools.getTool, { toolId });
    expect(after?.photos.map((p) => [p.id, p.isCover])).toEqual([
      [first, true],
      [third, false],
    ]);
  });
});

describe("who sees a photo (opt-out)", () => {
  test("anyone sees the cover, including the public page, until the owner opts out", async () => {
    const { t, sam, toolId } = await setup();
    const cover = await upload(sam, toolId);
    const [listed] = await t.query(api.tools.publicAvailableTools, {});
    expect(listed.photoUrl).toBe(`/photos/${toolId}?p=${cover}&size=thumb`);

    const url = new URL((await link(t, toolId, cover, "thumb"))!);
    expect(url.host).toBe("localhost:9000");
    expect(url.pathname).toBe(`/photos/tools/${toolId}/${cover}-thumb.jpg`);
    expect(Number(url.searchParams.get("X-Amz-Expires"))).toBe(600);
    expect(url.searchParams.get("response-cache-control")).toBe("private, max-age=300");
  });

  test("the other photos, and every photo after opting out, are for members only", async () => {
    const { t, sam, ana, toolId } = await setup();
    const cover = await upload(sam, toolId);
    const second = await upload(sam, toolId);
    expect(await link(t, toolId, second)).toBeNull();
    expect(await link(ana, toolId, second)).toMatch(/^http:\/\/localhost:9000\//);

    await sam.mutation(api.photos.setPhotoMembersOnly, { toolId, membersOnly: true });
    const [listed] = await t.query(api.tools.publicAvailableTools, {});
    expect(listed.photoUrl).toBeNull();
    expect(await link(t, toolId, cover)).toBeNull();
    expect(await link(ana, toolId, cover)).toMatch(/^http:\/\/localhost:9000\//);
  });

  test("only the owner can change the setting, the cover or remove a photo", async () => {
    const { ana, sam, toolId } = await setup();
    const photo = await upload(sam, toolId);
    expect(
      await errorCode(ana.mutation(api.photos.setPhotoMembersOnly, { toolId, membersOnly: true })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(ana.mutation(api.photos.removePhoto, { toolId, photo }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(ana.mutation(api.photos.setCoverPhoto, { toolId, photo }))).toBe(
      "FORBIDDEN",
    );
  });

  test("no link for an unknown photo, a bogus id, or a deleted tool", async () => {
    const { t, sam, toolId } = await setup();
    expect(await link(t, toolId, "missing")).toBeNull();
    expect(await link(t, "not-an-id", "missing")).toBeNull();
    const photo = await upload(sam, toolId);
    await sam.mutation(api.tools.deleteTool, { toolId });
    expect(await link(t, toolId, photo)).toBeNull();
  });
});

describe("removing photos", () => {
  test("removing one or deleting the listing unlinks them and deletes both sizes", async () => {
    const { t, sam, toolId } = await setup();
    const first = await upload(sam, toolId);
    const second = await upload(sam, toolId);
    await sam.mutation(api.photos.removePhoto, { toolId, photo: first });
    expect((await sam.query(api.tools.getTool, { toolId }))?.photos.map((p) => p.id)).toEqual([
      second,
    ]);
    expect(await errorCode(sam.mutation(api.photos.removePhoto, { toolId, photo: first }))).toBe(
      "NOT_FOUND",
    );

    await sam.mutation(api.tools.deleteTool, { toolId });
    const deletes = (await scheduled(t)).filter((f) => f.name === "photos:deleteObjects");
    const key = (name: string) => `tools/${toolId}/${name}`;
    expect(deletes.map((f) => f.args[0])).toEqual([
      { keys: [`${key(first)}.jpg`, `${key(first)}-thumb.jpg`] },
      { keys: [`${key(second)}.jpg`, `${key(second)}-thumb.jpg`] },
    ]);
  });
});
