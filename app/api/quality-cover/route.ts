import { createHash } from "node:crypto";
import { generateMediaCover } from "@/lib/generate-media-cover";
import { getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { thumbnailWidth } from "@/lib/thumbnail-width";
import { resizeThumbnail } from "@/lib/resize-thumbnail";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  if (!id) return missing();
  const user = await getSessionUser();
  const media = await prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(user) },
    select: { filePath: true, durationSec: true, fileSize: true, isHidden: true },
  });
  if (!media) return missing();
  const image = await generateMediaCover({ ...media, id });
  if (!image) return missing();
  const width = thumbnailWidth(params.get("width"));
  const headers = new Headers({
    "Cache-Control": media.isHidden ? "private, no-store" : "private, no-cache",
    Vary: "Cookie", "X-Content-Type-Options": "nosniff",
  });
  if (!media.isHidden) {
    const opaque = `"${createHash("sha256").update(image).digest("hex")}${width ? `-w${width}` : ""}"`;
    const etag = width ? `W/${opaque}` : opaque;
    headers.set("ETag", etag);
    const match = request.headers.get("If-None-Match");
    if (match && (match.trim() === "*" || match.split(",").some(tag => tag.trim().replace(/^W\//, "") === opaque))) {
      return new Response(null, { status: 304, headers });
    }
  }
  const resized = width ? await resizeThumbnail(image, width) : null;
  const body = resized ?? image;
  headers.set("Content-Type", resized ? "image/webp" : "image/jpeg");
  return new Response(new Uint8Array(body), { headers });
}
