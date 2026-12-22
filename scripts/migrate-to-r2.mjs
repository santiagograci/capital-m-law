#!/usr/bin/env node
/**
 * One-time migration of Capital M Law data to Cloudflare R2.
 *
 * Reads the JSON documents / photos exported from Vercel Blob (the default is
 * .r2-migration/legacy, produced from the live legacy store), rewrites legacy
 * Vercel Blob image URLs to R2-backed app URLs, and uploads everything through
 * Wrangler into the BLOB_BUCKET bucket declared in wrangler.jsonc.
 *
 * Usage:
 *   node scripts/migrate-to-r2.mjs --local
 *   node scripts/migrate-to-r2.mjs --remote
 *   node scripts/migrate-to-r2.mjs --remote --source .r2-migration/legacy
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const MIME = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
};

const DATABASES = [
  { key: "_db/blog-posts.json", local: "content/blog/posts.json" },
  { key: "_db/team-members.json", local: "content/team/members.json" },
  { key: "_db/life-moments.json", local: "content/life/moments.json" },
];

function parseArgs(argv) {
  const args = { remote: false, local: false, source: null, persistTo: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--remote") args.remote = true;
    else if (arg === "--local") args.local = true;
    else if (arg === "--source") args.source = argv[++i];
    else if (arg === "--persist-to") args.persistTo = argv[++i];
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/migrate-to-r2.mjs (--local | --remote) [--source DIR] [--persist-to DIR]");
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (args.remote === args.local) throw new Error("Pass exactly one of --local or --remote");
  return args;
}

function mimeFor(name) {
  return MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";
}

function encodeKey(key) {
  return key.split("/").map(encodeURIComponent).join("/");
}

/**
 * Legacy Blob uploads had no folder prefix and a random suffix. Keep their
 * original filename as the R2 key, under uploads/, so the existing [file]
 * route can serve them after URL encoding. gallery/ files keep their folder.
 */
function targetForLegacyPathname(pathname) {
  const normalized = pathname.replace(/^\/+/, "");
  if (normalized.startsWith("gallery/")) {
    return { key: normalized, url: `/api/uploads/${encodeKey(normalized.slice("gallery/".length))}` };
  }
  if (normalized.startsWith("uploads/")) {
    return { key: normalized, url: `/api/uploads/${encodeURIComponent(normalized.slice("uploads/".length))}` };
  }
  if (normalized.startsWith("blog-uploads/")) {
    return { key: normalized, url: `/api/blog/uploads/${encodeURIComponent(normalized.slice("blog-uploads/".length))}` };
  }
  if (normalized.includes("/")) {
    throw new Error(`Unsupported legacy blob pathname (nested): ${normalized}`);
  }
  return { key: `uploads/${normalized}`, url: `/api/uploads/${encodeURIComponent(normalized)}` };
}

function legacyBlobPathname(value) {
  if (!/^https?:\/\//i.test(value)) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!url.hostname.endsWith(".public.blob.vercel-storage.com")) return null;
  return decodeURIComponent(url.pathname).replace(/^\/+/, "");
}

function rewriteDocument(value) {
  if (typeof value === "string") {
    const legacyPathname = legacyBlobPathname(value);
    return legacyPathname ? targetForLegacyPathname(legacyPathname).url : value;
  }
  if (Array.isArray(value)) return value.map(rewriteDocument);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewriteDocument(child)]));
  }
  return value;
}

function isImageKey(pathname) {
  return Boolean(MIME[path.extname(pathname).toLowerCase()]);
}

function collectFilesRecursively(dir, prefix = "") {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...collectFilesRecursively(path.join(dir, entry.name), relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

function putObject({ args, bucket, key, filePath, contentType }) {
  const cliArgs = [wrangler, "r2", "object", "put", `${bucket}/${key}`, "--file", filePath, "--content-type", contentType];
  if (args.remote) cliArgs.push("--remote");
  else {
    cliArgs.push("--local");
    if (args.persistTo) cliArgs.push("--persist-to", path.resolve(root, args.persistTo));
  }
  const result = spawnSync(process.execPath, cliArgs, { cwd: root, env: process.env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`wrangler r2 object put failed for ${key} (exit ${result.status})`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(
    readFileSync(path.join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""),
  );
  const r2 = (config.r2_buckets ?? []).find((binding) => binding.binding === "BLOB_BUCKET");
  if (!r2?.bucket_name) throw new Error("BLOB_BUCKET is not declared in wrangler.jsonc");
  const bucket = r2.bucket_name;

  const snapshot = path.join(root, ".r2-migration", "legacy");
  const useSnapshot = args.source ? path.resolve(root, args.source) : snapshot;
  const snapshotExists = existsSync(path.join(useSnapshot, "_db", "blog-posts.json"));
  if (args.source && !snapshotExists) throw new Error(`No legacy snapshot found at ${useSnapshot}`);
  if (existsSync(wrangler) === false) throw new Error("wrangler is not installed; run npm install first");

  const documents = [];
  for (const db of DATABASES) {
    const snapshotFile = path.join(useSnapshot, db.key);
    const file = snapshotExists ? snapshotFile : path.join(root, db.local);
    if (!existsSync(file)) throw new Error(`Missing source document: ${file}`);
    const original = JSON.parse(readFileSync(file, "utf8"));
    documents.push({ key: db.key, value: rewriteDocument(original) });
  }
  // Reviews are not persisted by the current app, but do not lose one if an export ever contains it.
  const reviewsFile = path.join(useSnapshot, "_db/reviews.json");
  if (snapshotExists && existsSync(reviewsFile)) {
    documents.push({ key: "_db/reviews.json", value: rewriteDocument(JSON.parse(readFileSync(reviewsFile, "utf8"))) });
  }

  const images = [];
  if (snapshotExists) {
    const manifestFile = path.join(root, ".r2-migration", "legacy-manifest.json");
    const pathnames = existsSync(manifestFile)
      ? JSON.parse(readFileSync(manifestFile, "utf8")).map((item) => item.pathname)
      : collectFilesRecursively(useSnapshot);
    for (const pathname of pathnames) {
      if (pathname.startsWith("_db/") || !isImageKey(pathname)) continue;
      const filePath = path.join(useSnapshot, pathname);
      if (!existsSync(filePath)) throw new Error(`Missing exported image: ${filePath}`);
      images.push({ key: targetForLegacyPathname(pathname).key, filePath, contentType: mimeFor(pathname) });
    }
  }

  const mode = args.remote ? "REMOTE" : "LOCAL";
  console.log(`[r2-migrate] mode=${mode} bucket=${bucket} source=${snapshotExists ? useSnapshot : "bundled content/ seeds"}`);
  for (const image of images) {
    console.log(`[r2-migrate] image -> ${image.key}`);
    putObject({ args, bucket, ...image });
  }

  const temporaryDir = mkdtempSync(path.join(tmpdir(), "capm-r2-"));
  try {
    for (const document of documents) {
      if (document.value === null) continue;
      const serialized = JSON.stringify(document.value, null, 2) + "\n";
      const tempFile = path.join(temporaryDir, path.basename(document.key));
      writeFileSync(tempFile, serialized, "utf8");
      console.log(`[r2-migrate] json  -> ${document.key}`);
      putObject({ args, bucket, key: document.key, filePath: tempFile, contentType: "application/json" });
    }
  } finally {
    rmSync(temporaryDir, { recursive: true, force: true });
  }
  console.log(`[r2-migrate] done: ${images.length} images and ${documents.length} JSON documents`);
}

try {
  main();
} catch (error) {
  console.error(`[r2-migrate] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
