import "server-only";

import {
  deleteR2Object,
  IMAGE_MIME_BY_EXT,
  isSafeImageFilename,
  putR2Object,
  readR2Image,
} from "@/lib/r2-storage";

/** Generic staff uploads (team, life and blog editor) stored in R2 under uploads/. */

const UPLOAD_PREFIX = "uploads";

export const ALLOWED_IMAGE_TYPES = new Set(Object.values(IMAGE_MIME_BY_EXT));
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export async function saveMediaUpload(file: File): Promise<string> {
  const ext =
    Object.entries(IMAGE_MIME_BY_EXT).find(([, mime]) => mime === file.type)?.[0] ?? ".jpg";
  const name = `${crypto.randomUUID()}${ext}`;
  const contentType = file.type || IMAGE_MIME_BY_EXT[ext] || "image/jpeg";
  const body = await file.arrayBuffer();

  await putR2Object(`${UPLOAD_PREFIX}/${name}`, body, contentType);
  return `/api/uploads/${name}`;
}

export async function readMediaUpload(
  name: string,
): Promise<{ body: Uint8Array; type: string } | null> {
  if (!isSafeImageFilename(name)) return null;
  return readR2Image(`${UPLOAD_PREFIX}/${name}`);
}

export async function deleteMediaUpload(url: string | null): Promise<void> {
  if (!url) return;
  const pathname = url.split(/[?#]/, 1)[0];
  const prefix = pathname.startsWith("/api/uploads/")
    ? "/api/uploads/"
    : pathname.startsWith("/uploads/")
      ? "/uploads/"
      : null;
  if (!prefix) return;

  let name: string;
  try {
    name = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    return;
  }
  if (!isSafeImageFilename(name)) return;
  await deleteR2Object(`${UPLOAD_PREFIX}/${name}`);
}
