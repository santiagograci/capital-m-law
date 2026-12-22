import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";

const MISSING_BINDING_MESSAGE =
  'Cloudflare R2 binding "BLOB_BUCKET" is not available. Check wrangler.jsonc and restart the dev/preview server.';

type R2HttpMetadata = { contentType?: string };

type R2PutValue = ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob;

/** Structural subset of Cloudflare's R2Bucket used by this application. */
export interface R2BucketBinding {
  put(
    key: string,
    value: R2PutValue,
    options?: { httpMetadata?: R2HttpMetadata },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBodyBinding | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<R2ListResult>;
}

export interface R2ObjectBinding {
  key: string;
  size: number;
}

export interface R2ObjectBodyBinding extends R2ObjectBinding {
  httpMetadata?: R2HttpMetadata;
  json<T>(): Promise<T>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

type R2ListResult = { objects: R2ObjectBinding[]; delimitedPrefixes: string[] } & (
  | { truncated: false }
  | { truncated: true; cursor: string }
);

type BlobEnv = { BLOB_BUCKET?: R2BucketBinding };

/** Returns the R2 bucket declared as BLOB_BUCKET in wrangler.jsonc. */
export async function getR2Bucket(): Promise<R2BucketBinding> {
  const { env } = await getCloudflareContext({ async: true });
  const bucket = (env as unknown as BlobEnv).BLOB_BUCKET;
  if (!bucket) throw new Error(MISSING_BINDING_MESSAGE);
  return bucket;
}

export async function putR2Object(
  key: string,
  body: R2PutValue,
  contentType: string,
): Promise<void> {
  const bucket = await getR2Bucket();
  await bucket.put(key, body, { httpMetadata: { contentType } });
}

export async function getR2Object(key: string): Promise<R2ObjectBodyBinding | null> {
  const bucket = await getR2Bucket();
  return bucket.get(key);
}

export async function getR2Json<T>(key: string): Promise<T | null> {
  const object = await getR2Object(key);
  if (!object) return null;
  return object.json<T>();
}

export async function deleteR2Object(key: string): Promise<void> {
  const bucket = await getR2Bucket();
  await bucket.delete(key);
}

/** Lists every object under a prefix, following R2 pagination cursors. */
export async function listR2Objects(prefix: string): Promise<R2ObjectBinding[]> {
  const bucket = await getR2Bucket();
  const objects: R2ObjectBinding[] = [];
  let page = await bucket.list({ prefix });
  objects.push(...page.objects);
  while (page.truncated) {
    page = await bucket.list({ prefix, cursor: page.cursor });
    objects.push(...page.objects);
  }
  return objects;
}

export const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
};

/** A single image filename segment safe to use under an R2 upload prefix. */
export function isSafeImageFilename(name: string): boolean {
  if (!name || name.length > 512 || name === "." || name === "..") return false;
  if (name.includes("/") || name.includes("\\") || name.includes("\0")) return false;
  return Object.hasOwn(IMAGE_MIME_BY_EXT, imageExtension(name));
}

export function imageExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

export async function readR2Image(
  key: string,
): Promise<{ body: Uint8Array<ArrayBuffer>; type: string } | null> {
  const object = await getR2Object(key);
  if (!object) return null;

  const type =
    object.httpMetadata?.contentType ??
    IMAGE_MIME_BY_EXT[imageExtension(key)] ??
    "application/octet-stream";
  const body = new Uint8Array(await object.arrayBuffer());
  return { body, type };
}
