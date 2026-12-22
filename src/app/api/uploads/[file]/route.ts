import { readMediaUpload } from "@/lib/media-store";

/**
 * Serves staff-uploaded images from the BLOB_BUCKET R2 bucket (`uploads/`).
 * New filenames are random UUIDs, so their content is immutable.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/uploads/[file]">) {
  const { file } = await ctx.params;
  const upload = await readMediaUpload(file);
  if (!upload) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(upload.body), {
    headers: {
      "Content-Type": upload.type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
