import { prisma } from "@/lib/prisma";
import MediaGrid from "@/components/MediaGrid";
import { parseLibraryFilter, type SearchParamsRecord } from "@/lib/media-filter";
import { getSessionUser } from "@/lib/api-auth";
import { getUserMediaState, progressRatio, watchState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { buildHomeFeed } from "@/lib/home-feed";
import { getMarkerLabels } from "@/lib/media-markers";
import SubtitleSearch from "@/components/SubtitleSearch";
import { libraryItemSelect, queryLibrary } from "@/lib/library-query";

export const dynamic = "force-dynamic";

// 홈 상단 "이어서 보기"에 보여줄 최대 개수
const CONTINUE_WATCHING_LIMIT = 8;

export default async function LibraryPage({ searchParams, mode = "discover" }: { searchParams: Promise<SearchParamsRecord>; mode?: "discover" | "library" }) {
  const params = await searchParams;
  const user = await getSessionUser();
  await getMarkerLabels(); // 기존 DB의 구간 표를 비파괴적으로 준비한다.
  const filter = parseLibraryFilter(params);
  const requestedPage = Number.parseInt(String(params.page ?? "1"), 10) || 1;
  const requestedSize = Number(params.size); const pageSize = [24, 48, 96].includes(requestedSize) ? requestedSize : 24;
  const [pageResult, userState, media, libraryTotal, persons, tags, resume] = await Promise.all([
    queryLibrary(filter, user, requestedPage, pageSize),
    getUserMediaState(user?.id ?? null),
    mode === "discover" ? prisma.media.findMany({ where: visibleMediaWhere(user), orderBy: { createdAt: "desc" }, select: libraryItemSelect, take: 120 }) : Promise.resolve([]),
    prisma.media.count({ where: visibleMediaWhere(user) }),
    prisma.person.findMany({ where: { medias: { some: visibleMediaWhere(user) } }, select: { name: true }, orderBy: { name: "asc" } }),
    prisma.tag.findMany({ where: { medias: { some: { media: visibleMediaWhere(user) } } }, select: { name: true }, orderBy: { name: "asc" } }),
    user ? prisma.watchProgress.findMany({ where: { userId: user.id, completed: false, position: { gte: 15 }, duration: { gt: 0 }, media: visibleMediaWhere(user) }, orderBy: { updatedAt: "desc" }, take: CONTINUE_WATCHING_LIMIT, include: { media: { select: libraryItemSelect } } }) : Promise.resolve([]),
  ]);

  const enrich = (m: (typeof pageResult.items)[number]) => ({
    ...m,
    isFavorite: userState.favorites.has(m.id),
    progress: progressRatio(userState.progress.get(m.id)),
    ...(user && { watchState: watchState(userState.progress.get(m.id)) }),
  });
  const items = pageResult.items.map(enrich);
  const continueWatching = resume.map(p => ({ ...enrich(p.media), position: p.position }));
  return (
    <>{mode === "library" && <SubtitleSearch />}<MediaGrid
      mode={mode}
      initialMedia={items}
      feedMedia={media.map(enrich)}
      serverPaging={{ total: pageResult.total, libraryTotal, pageSize }}
      facets={{ persons: persons.map(p => p.name), tags: tags.map(t => t.name) }}
      continueWatching={continueWatching}
      feed={buildHomeFeed(media, userState.favorites, userState.progress, Boolean(user))}
      initialFilter={filter}
      initialPage={pageResult.page}
    /></>
  );
}
