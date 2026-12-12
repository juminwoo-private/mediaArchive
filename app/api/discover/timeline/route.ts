import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { archiveRange } from "@/lib/archive-month";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { getThumbnailSrc } from "@/lib/media-url";

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const params = new URL(req.url).searchParams;
  const range = archiveRange(params.get("month") ?? "");
  const personId = params.get("person");
  const page = Number(params.get("page") || 0);
  if (!range || !Number.isInteger(page) || page < 0 || page > 100000) return new Response(null, { status: 400 });
  const rows = await prisma.media.findMany({
    where: { AND: visibleMediaWhere(user), type: "VIDEO", ...(personId && { personId }),
      OR: [{ recordedAt: range }, { recordedAt: null, createdAt: range }] },
    orderBy: [{ viewCount: "desc" }, { id: "asc" }], take: 12, skip: page * 12,
    select: { id: true, title: true, person: { select: { name: true, id: true } }, recordedAt: true, createdAt: true,
      thumbnailPath: true, filePath: true, durationSec: true },
  });
  return Response.json(rows.map(({ thumbnailPath, filePath, ...row }) => ({
    ...row, image: getThumbnailSrc(row.id, thumbnailPath), external: !filePath,
  })), { headers: { "Cache-Control": "private, no-store" } });
}
