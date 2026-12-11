import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { libraryOrderBy, libraryWhere } from "@/lib/library-query";
import { refreshLibrarySearch } from "@/lib/library-search";
import { parseLibraryFilter, parseSearchQuery, type SearchParamsRecord } from "@/lib/media-filter";
import type { MindmapMediaItem } from "@/lib/mindmap-layout";

export const dynamic = "force-dynamic";

const MAX_MINDMAP_ITEMS = 240;

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    const url = new URL(req.url);
    const params: SearchParamsRecord = {};
    for (const [key, value] of url.searchParams.entries()) {
      params[key] = value;
    }

    const filter = parseLibraryFilter(params);
    if (parseSearchQuery(filter.q).length) await refreshLibrarySearch();

    const where = libraryWhere(filter, user);
    const orderBy = libraryOrderBy(filter.sort);

    const [total, rows] = await Promise.all([
      prisma.media.count({ where }),
      prisma.media.findMany({
        where,
        orderBy,
        take: MAX_MINDMAP_ITEMS,
        select: {
          id: true,
          title: true,
          memo: true,
          thumbnailPath: true,
          durationSec: true,
          height: true,
          viewCount: true,
          person: { select: { id: true, name: true, profileImage: true } },
          tags: { select: { tag: { select: { name: true } } } },
        },
      }),
    ]);

    const items: MindmapMediaItem[] = rows.map(row => ({
      id: row.id,
      title: row.title,
      memo: row.memo,
      thumbnailPath: row.thumbnailPath,
      durationSec: row.durationSec,
      height: row.height,
      viewCount: row.viewCount,
      person: row.person,
      tags: row.tags.map(t => t.tag.name),
    }));

    return NextResponse.json({ total, items });
  } catch {
    return NextResponse.json({ error: "마인드맵 데이터를 불러오지 못했습니다." }, { status: 500 });
  }
}
