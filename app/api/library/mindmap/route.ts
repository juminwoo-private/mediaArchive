import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { libraryOrderBy, libraryWhere } from "@/lib/library-query";
import { refreshLibrarySearch } from "@/lib/library-search";
import { parseLibraryFilter, parseSearchQuery, type SearchParamsRecord } from "@/lib/media-filter";
import { MAX_MINDMAP_ITEMS, queryMindmapItems } from "@/lib/mindmap-query";

export const dynamic = "force-dynamic";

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

    const [total, items] = await Promise.all([
      prisma.media.count({ where }),
      queryMindmapItems({ where, orderBy, take: MAX_MINDMAP_ITEMS }),
    ]);

    return NextResponse.json({ total, items });
  } catch {
    return NextResponse.json({ error: "마인드맵 데이터를 불러오지 못했습니다." }, { status: 500 });
  }
}
