import { readR2Image } from "@/lib/r2-storage";

const GALLERY_PREFIX = "gallery/";
const SAFE_GALLERY_KEY = /^[a-z0-9][a-z0-9._/-]*\.(jpe?g|png|webp|avif|gif)$/i;

function isSafeGalleryKey(key: string): boolean {
  if (!SAFE_GALLERY_KEY.test(key)) return false;
  return key.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

/** Serves gallery photos stored under gallery/ in the BLOB_BUCKET R2 bucket. */
export async function GET(_req: Request, ctx: RouteContext<"/api/gallery/[...key]">) {
  const { key } = await ctx.params;
  const relativeKey = key.join("/");
  if (!isSafeGalleryKey(relativeKey)) return new Response("Not found", { status: 404 });

  const image = await readR2Image(`${GALLERY_PREFIX}${relativeKey}`);
  if (!image) return new Response("Not found", { status: 404 });

  return new Response(image.body, {
    headers: {
      "Content-Type": image.type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
