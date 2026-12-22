/**
 * Compatibility alias for URLs generated before the image routes were unified.
 * The canonical public image route is /api/uploads/[...file].
 */
export async function GET(request: Request, ctx: RouteContext<"/api/gallery/[...key]">) {
  const { key } = await ctx.params;
  const canonicalPath = key.map((segment) => encodeURIComponent(segment)).join("/");
  return Response.redirect(new URL(`/api/uploads/${canonicalPath}`, request.url), 308);
}
