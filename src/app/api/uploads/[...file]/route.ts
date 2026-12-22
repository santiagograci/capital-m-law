import { readUploadedImage } from "@/lib/media-store";

/**
 * Serves R2 images through one canonical public route.
 * uploads/<path> is checked first; gallery/<path> is the fallback.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/uploads/[...file]">) {
  const { file } = await ctx.params;
  const upload = await readUploadedImage(file);
  if (!upload) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(upload.body), {
    headers: {
      "Content-Type": upload.type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
