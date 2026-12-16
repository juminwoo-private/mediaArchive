import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/api-auth";
import { followedArtistIds } from "@/lib/artist-follow";
import { libraryWhere } from "@/lib/library-query";
import { EMPTY_FILTER } from "@/lib/media-filter";
import { prisma } from "@/lib/prisma";
import { visitTimestamp, type VisitSummaryResult } from "@/lib/visit-summary";

export async function GET(request: Request) {
  const since = visitTimestamp(new URL(request.url).searchParams.get("since") ?? "");
  const until = Date.now();
  if (!since || since >= until) {
    return NextResponse.json({ error: "방문 시각을 확인할 수 없습니다." }, { status: 400 });
  }
  const user = await getSessionUser();
  const ids = user ? await followedArtistIds(user.id) : [];
  const where = libraryWhere({ ...EMPTY_FILTER, visitVideos: { since, until } }, user);
  const [total, artists] = await prisma.$transaction([
    prisma.media.count({ where }),
    prisma.person.findMany({
      where: { id: { in: ids }, medias: { some: where } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, _count: { select: { medias: { where } } } },
    }),
  ]);
  const summary: VisitSummaryResult = {
    until, total,
    artists: artists.map(({ id, name, _count }) => ({ id, name, count: _count.medias })),
  };
  return NextResponse.json(summary, { headers: { "Cache-Control": "private, no-store" } });
}
