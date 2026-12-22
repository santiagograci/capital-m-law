import "server-only";

import { unstable_cache } from "next/cache";
import type { BlogLanguage, BlogPost } from "@/types/blog";
import seedPosts from "../../../content/blog/posts.json";
import {
  deleteR2Object,
  getR2Json,
  IMAGE_MIME_BY_EXT,
  isSafeImageFilename,
  putR2Object,
  readR2Image,
} from "@/lib/r2-storage";
import { toLocalizedText } from "./utils";

/**
 * Blog persistence backed by the BLOB_BUCKET R2 binding.
 * JSON documents live under _db/ and uploaded covers under blog-uploads/.
 */

const POSTS_KEY = "_db/blog-posts.json";
const BLOG_UPLOAD_PREFIX = "blog-uploads";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_IMAGE_TYPES = new Set(Object.values(IMAGE_MIME_BY_EXT));

// Serialize writes within this isolate to avoid lost updates.
let writeQueue: Promise<unknown> = Promise.resolve();

function normalizePosts(raw: unknown[]): BlogPost[] {
  return (raw as Record<string, unknown>[]).map((p) => {
    const lang: BlogLanguage = p.language === "es" ? "es" : "en";
    return {
      ...(p as unknown as BlogPost),
      language: lang,
      title: toLocalizedText(p.title, lang),
      excerpt: toLocalizedText(p.excerpt, lang),
      content: toLocalizedText(p.content, lang),
    };
  });
}

/** Returns null when the object does not exist yet; invalid JSON throws. */
async function readFromBucket(): Promise<BlogPost[] | null> {
  const parsed = await getR2Json<unknown>(POSTS_KEY);
  if (parsed === null) return null;
  if (!Array.isArray(parsed)) throw new Error(`R2 object ${POSTS_KEY} is not a JSON array`);
  return normalizePosts(parsed);
}

async function readRawOrSeed(): Promise<BlogPost[]> {
  try {
    const stored = await readFromBucket();
    if (stored !== null) return stored;
  } catch (err) {
    console.warn("[blog/store] Could not read from R2, using bundled seed:", err);
  }
  return normalizePosts(seedPosts as unknown[]);
}

async function writeRaw(posts: BlogPost[]): Promise<void> {
  const serialized = JSON.stringify(posts, null, 2) + "\n";
  await putR2Object(POSTS_KEY, serialized, "application/json");
}

const readCachedPosts = unstable_cache(
  async (): Promise<BlogPost[]> => readRawOrSeed(),
  ["r2-blog-posts"],
  { revalidate: 86400, tags: ["blog-posts"] }
);

export async function readAllPosts(): Promise<BlogPost[]> {
  return readCachedPosts();
}

/** Runs `mutator` against the latest R2 data under a write lock and persists the result. */
export function mutatePosts<T>(
  mutator: (posts: BlogPost[]) => { posts: BlogPost[]; result: T } | Promise<{ posts: BlogPost[]; result: T }>,
): Promise<T> {
  const run = writeQueue.then(async () => {
    const current = (await readFromBucket()) ?? normalizePosts(seedPosts as unknown[]);
    const { posts, result } = await mutator(current);
    await writeRaw(posts);
    return result;
  });
  writeQueue = run.catch(() => undefined);
  return run;
}

export async function saveUpload(file: File): Promise<string> {
  const ext =
    Object.entries(IMAGE_MIME_BY_EXT).find(([, mime]) => mime === file.type)?.[0] ?? ".jpg";
  const name = `${crypto.randomUUID()}${ext}`;
  const contentType = file.type || IMAGE_MIME_BY_EXT[ext] || "image/jpeg";
  const body = await file.arrayBuffer();

  await putR2Object(`${BLOG_UPLOAD_PREFIX}/${name}`, body, contentType);
  return `/api/blog/uploads/${name}`;
}

export async function readUpload(name: string): Promise<{ body: Uint8Array; type: string } | null> {
  if (!isSafeImageFilename(name)) return null;
  return readR2Image(`${BLOG_UPLOAD_PREFIX}/${name}`);
}

export async function deleteUpload(url: string | null): Promise<void> {
  if (!url) return;
  const pathname = url.split(/[?#]/, 1)[0];

  let prefix: string | null = null;
  let keyPrefix: string | null = null;
  if (pathname.startsWith("/api/blog/uploads/") || pathname.startsWith("/blog/uploads/")) {
    prefix = pathname.startsWith("/api/blog/uploads/") ? "/api/blog/uploads/" : "/blog/uploads/";
    keyPrefix = BLOG_UPLOAD_PREFIX;
  } else if (pathname.startsWith("/api/uploads/") || pathname.startsWith("/uploads/")) {
    prefix = pathname.startsWith("/api/uploads/") ? "/api/uploads/" : "/uploads/";
    keyPrefix = "uploads";
  }
  if (!prefix || !keyPrefix) return;

  let name: string;
  try {
    name = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    return;
  }
  if (!isSafeImageFilename(name)) return;
  await deleteR2Object(`${keyPrefix}/${name}`);
}
