import { generateMediaCover } from "@/lib/generate-media-cover";
import { getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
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
  return new Response(new Uint8Array(image), { headers: {
    "Content-Type": "image/jpeg", "Cache-Control": media.isHidden ? "private, no-store" : "private, max-age=3600",
    Vary: "Cookie", "X-Content-Type-Options": "nosniff",
  } });
}
