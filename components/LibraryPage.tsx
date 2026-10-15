import { prisma } from "@/lib/prisma";
import MediaGrid from "@/components/MediaGrid";
import { parseLibraryFilter, type SearchParamsRecord } from "@/lib/media-filter";
import { getSessionUser } from "@/lib/api-auth";
import { getUserMediaState, progressRatio, watchState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { buildHomeFeed } from "@/lib/home-feed";
import { getMarkerLabels } from "@/lib/media-markers";

export const dynamic = "force-dynamic";

// 홈 상단 "이어서 보기"에 보여줄 최대 개수
const CONTINUE_WATCHING_LIMIT = 8;

export default async function LibraryPage({ searchParams, mode = "discover" }: { searchParams: Promise<SearchParamsRecord>; mode?: "discover" | "library" }) {
  const params = await searchParams;
  const user = await getSessionUser();
  const [media, userState, markerLabels] = await Promise.all([
    prisma.media.findMany({
      where: visibleMediaWhere(user),
      orderBy: { createdAt: "desc" },
      include: {
        person: true,
        tags: { include: { tag: true } },
        _count: { select: { comments: true } },
      },
    }),
    getUserMediaState(user?.id ?? null),
    getMarkerLabels(),
  ]);

  const items = media.map(m => ({
    ...m,
    isFavorite: userState.favorites.has(m.id),
    progress: progressRatio(userState.progress.get(m.id)),
    ...(user && { watchState: watchState(userState.progress.get(m.id)) }),
    markers: markerLabels.get(m.id) ?? [],
  }));

  const continueWatching = items
    .filter(m => m.progress !== undefined)
    .sort((a, b) => userState.progress.get(b.id)!.updatedAt.getTime() - userState.progress.get(a.id)!.updatedAt.getTime())
    .slice(0, CONTINUE_WATCHING_LIMIT)
    .map(m => ({ ...m, position: userState.progress.get(m.id)!.position }));

  const page = Number.parseInt(String(params.page ?? "1"), 10);
  return (
    <MediaGrid
      mode={mode}
      initialMedia={items}
      continueWatching={continueWatching}
      feed={buildHomeFeed(media, userState.favorites, userState.progress, Boolean(user))}
      initialFilter={parseLibraryFilter(params)}
      initialPage={Number.isFinite(page) && page > 0 ? page : 1}
    />
  );
}
