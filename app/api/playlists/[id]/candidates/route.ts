import { NextResponse } from "next/server";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { findOwnPlaylist } from "@/lib/playlists";
import { queryLibrary } from "@/lib/library-query";
import { EMPTY_FILTER } from "@/lib/media-filter";
import { getThumbnailSrc } from "@/lib/media-url";
import { AUDIO_EXTENSIONS } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { extname } from "node:path";

export const dynamic = "force-dynamic";

/** 재생목록에서 추가할 수 있는 보관함 항목 검색 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!(await findOwnPlaylist(user, id))) return notFound("재생목록을 찾을 수 없습니다");
  const search = new URL(req.url).searchParams;
  const requestedPage = Number(search.get("page"));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const result = await queryLibrary({ ...EMPTY_FILTER, q: (search.get("q") ?? "").slice(0, 200) }, user, page, 24);
  const audioCandidates = result.items.filter(item => !item.height && !item.width);
  const files = audioCandidates.length ? await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { id: { in: audioCandidates.map(item => item.id) } }] },
    select: { id: true, filePath: true },
  }) : [];
  const audioIds = new Set(files.filter(item => AUDIO_EXTENSIONS.has(extname(item.filePath).toLowerCase())).map(item => item.id));
  return NextResponse.json({
    total: result.total, page: result.page, pageSize: result.pageSize,
    items: result.items.map(item => ({
      id: item.id, title: item.title, thumb: getThumbnailSrc(item.id, item.thumbnailPath),
      durationSec: item.durationSec, personName: item.person?.name ?? null,
      ...(audioIds.has(item.id) && { audioOnly: true }),
    })),
  });
}
