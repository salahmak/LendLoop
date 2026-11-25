import { describe, expect, test } from "vitest";
import { objectUrl, presign } from "./s3";

// The worked example from AWS's "Authenticating Requests: Using Query Parameters".
const AWS_EXAMPLE = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  now: Date.UTC(2013, 4, 24),
  expiresIn: 86400,
};

describe("presign", () => {
  test("matches AWS's published presigned GET example", async () => {
    const url = await presign({
      ...AWS_EXAMPLE,
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
    });
    expect(new URL(url).searchParams.get("X-Amz-Signature")).toBe(
      "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
    expect(url).toContain(
      "X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request",
    );
  });

  test("signs required headers, so a different upload size or type is refused", async () => {
    const base = { ...AWS_EXAMPLE, method: "PUT" as const, url: "http://localhost:9000/b/k.jpg" };
    const small = await presign({
      ...base,
      headers: { "content-type": "image/jpeg", "content-length": "100" },
    });
    const large = await presign({
      ...base,
      headers: { "content-type": "image/jpeg", "content-length": "999999" },
    });
    expect(new URL(small).searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host",
    );
    expect(new URL(small).searchParams.get("X-Amz-Signature")).not.toBe(
      new URL(large).searchParams.get("X-Amz-Signature"),
    );
  });

  test("encodes extra query parameters the way S3 expects", async () => {
    const url = await presign({
      ...AWS_EXAMPLE,
      method: "GET",
      url: "http://localhost:9000/b/k.jpg",
      query: { "response-cache-control": "private, max-age=300" },
    });
    expect(url).toContain("response-cache-control=private%2C%20max-age%3D300");
  });
});

describe("objectUrl", () => {
  test("builds path-style URLs and encodes each key segment", () => {
    expect(objectUrl("http://minio:9000/", "photos", "tools/a b.jpg")).toBe(
      "http://minio:9000/photos/tools/a%20b.jpg",
    );
    expect(objectUrl("http://minio:9000", "photos")).toBe("http://minio:9000/photos");
  });
});
