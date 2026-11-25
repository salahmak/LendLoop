/**
 * Presigned S3 URLs (AWS Signature V4, query-string form), written against Web
 * Crypto so it runs in Convex queries, mutations and actions alike. The same
 * code talks to MinIO locally and to AWS S3 or R2 in production (ADR 0007).
 */

import { toHex } from "./hmac";

const REGION = "us-east-1";

export type S3Config = {
  /** Where Convex reaches the bucket server (compose network). */
  endpoint: string;
  /** Where the browser reaches it. Signed URLs for the browser use this host. */
  publicEndpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export function s3Config(): S3Config {
  const read = (name: string) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set in the Convex deployment env`);
    return value;
  };
  return {
    endpoint: read("S3_ENDPOINT"),
    publicEndpoint: read("S3_PUBLIC_ENDPOINT"),
    bucket: read("S3_BUCKET"),
    accessKeyId: read("S3_ACCESS_KEY_ID"),
    secretAccessKey: read("S3_SECRET_ACCESS_KEY"),
  };
}

/** The URL of an object (or of the bucket itself when `key` is empty), path-style. */
export function objectUrl(endpoint: string, bucket: string, key = ""): string {
  const path = key ? `/${key.split("/").map(encode).join("/")}` : "";
  return `${endpoint.replace(/\/$/, "")}/${bucket}${path}`;
}

type PresignInput = {
  method: "GET" | "HEAD" | "PUT" | "DELETE";
  url: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Seconds the link stays valid after `now`. */
  expiresIn: number;
  now: number;
  /** Headers the caller must send with exactly these values (lower-case names). */
  headers?: Record<string, string>;
  /** Extra query parameters, e.g. `response-cache-control`. */
  query?: Record<string, string>;
};

export async function presign(input: PresignInput): Promise<string> {
  const url = new URL(input.url);
  const amzDate = new Date(input.now).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${REGION}/s3/aws4_request`;

  const headers: Record<string, string> = { host: url.host, ...input.headers };
  const headerNames = Object.keys(headers).sort();
  const signedHeaders = headerNames.join(";");

  const params: Record<string, string> = {
    ...input.query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${input.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(input.expiresIn),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  const query = Object.keys(params)
    .sort()
    .map((k) => `${encode(k)}=${encode(params[k])}`)
    .join("&");

  const canonicalRequest = [
    input.method,
    url.pathname,
    query,
    headerNames.map((h) => `${h}:${headers[h].trim()}\n`).join(""),
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    toHex(new Uint8Array(await sha256(canonicalRequest))),
  ].join("\n");

  let key = await hmac(new TextEncoder().encode(`AWS4${input.secretAccessKey}`), day);
  for (const part of [REGION, "s3", "aws4_request"]) key = await hmac(key, part);
  const signature = toHex(new Uint8Array(await hmac(key, stringToSign)));

  return `${url.origin}${url.pathname}?${query}&X-Amz-Signature=${signature}`;
}

/** RFC 3986 encoding, as SigV4 requires (encodeURIComponent leaves !'()* alone). */
function encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

async function sha256(text: string): Promise<ArrayBuffer> {
  return await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

async function hmac(key: BufferSource, text: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(text));
}
