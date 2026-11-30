import { prisma } from "@/lib/prisma";
import MediaGrid from "@/components/MediaGrid";
import EncoreTicket from "@/components/EncoreTicket";
import StageSpread from "@/components/StageSpread";
import { BINDER_PAGE_SIZE, parseLibraryFilter, toLibraryQuery, type SearchParamsRecord } from "@/lib/media-filter";
import { getSessionUser } from "@/lib/api-auth";
import { getUserMediaState, progressRatio, watchState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { buildHomeFeed } from "@/lib/home-feed";
import { featuredMusic } from "@/lib/featured-caption";
import { correspondingStageScene, prepareStageTiming, relatedStages } from "@/lib/stage-preview";
import { scenePreviewPoints } from "@/lib/highlight";
import { getMarkerLabels } from "@/lib/media-markers";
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
  const requestedSize = Number(params.size);
  const binderSize = mode === "library" && requestedSize === BINDER_PAGE_SIZE;
  const pageSize = binderSize || [24, 48, 96].includes(requestedSize) ? requestedSize : 24;
  const [pageResult, userState, media, libraryTotal, persons, tags, resume] = await Promise.all([
    queryLibrary(filter, user, requestedPage, pageSize),
    getUserMediaState(user?.id ?? null),
    mode === "discover" ? prisma.media.findMany({ where: visibleMediaWhere(user), orderBy: { createdAt: "desc" }, select: libraryItemSelect, take: 120 }) : Promise.resolve([]),
    prisma.media.count({ where: visibleMediaWhere(user) }),
    prisma.person.findMany({ where: { medias: { some: visibleMediaWhere(user) } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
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
  const feed = buildHomeFeed(media, userState.favorites, userState.progress, Boolean(user));
  const requestedStage = mode === "discover" && typeof params.stage === "string" ? params.stage : null;
  const stage = requestedStage ? media.find(item => item.id === requestedStage) ?? await prisma.media.findFirst({
    where: { AND: [visibleMediaWhere(user), { id: requestedStage }] }, select: libraryItemSelect,
  }) : null;
  const selected = stage ?? media.find(item => item.id === feed.featuredId);
  const seeds = [...(filter.q ? items : []), ...(selected ? [selected] : [])];
  const terms = new Set<string>();
  for (const item of seeds) {
    const song = featuredMusic(item.title, item.memo).song;
    const term = song?.match(/[\p{L}\p{N}]+/gu)?.sort((a, b) => b.length - a.length)[0];
    if (term) terms.add(term);
  }
  const candidates = terms.size ? await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { OR: [...terms].flatMap(term => [
      { title: { contains: term } }, { memo: { contains: term } },
    ]) }] },
    select: libraryItemSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  }) : [];
  const comparisons: { id: string; label: string }[] = [];
  const grouped = new Set<string>();
  for (const item of filter.q ? items : []) {
    if (grouped.has(item.id)) continue;
    const matches = relatedStages(item, candidates);
    if (!matches.length) continue;
    grouped.add(item.id);
    matches.forEach(match => grouped.add(match.id));
    comparisons.push({ id: item.id, label: `${item.person?.name} · ${featuredMusic(item.title, item.memo).song}` });
  }
  if (stage) {
    feed.featuredId = stage.id;
    feed.featuredReason = null;
    feed.rows = feed.rows.map(row => ({ ...row, ids: row.ids.filter(id => id !== stage.id) }));
  }
  const continueWatching = resume.map(p => ({ ...enrich(p.media), position: p.position }));
  const comparisonPool = [...new Map((stage ? [...candidates, ...media] : [...media, ...candidates]).map(item => [item.id, item])).values()];
  const alternatives = selected ? relatedStages(selected, comparisonPool) : [];
  const feedItems = [...new Map([...media, ...(stage ? [stage] : []), ...alternatives].map(item => [item.id, item])).values()];
  const timings = selected && alternatives.length ? await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { id: { in: [selected.id, ...alternatives.map(item => item.id)] } }] },
    select: { id: true, lyrics: true, lyricsOffsetMs: true, markers: { select: { label: true, startSec: true, endSec: true } } },
  }) : [];
  const timingById = new Map(timings.map(item => [item.id, prepareStageTiming(item)]));
  const previewPoints = selected ? scenePreviewPoints(selected.durationSec, selected.markers, Infinity) : [];
  const stageOptions = selected ? alternatives.map(item => ({
    id: item.id,
    scenes: Object.fromEntries(previewPoints.map(({ start }) => [start,
      correspondingStageScene(start, selected.durationSec!, item.durationSec!, timingById.get(selected.id), timingById.get(item.id)),
    ])),
  })) : [];
  const compareId = stageOptions.find(option => option.id === params.compare)?.id;
  const requestedScene = typeof params.scene === "string" && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(params.scene)
    ? Number(params.scene) : NaN;
  const previewStart = previewPoints.find(({ start }) => start === requestedScene)?.start;
  const initialComparison = stage ? {
    ...(compareId !== undefined && { stageId: compareId }),
    ...(previewStart !== undefined && { start: previewStart }),
  } : undefined;
  const homePage = mode === "discover" && pageResult.page === 1 && media.length > 0 && !toLibraryQuery(filter);
  return (
    <MediaGrid
      stageSpread={homePage && !stage ? <StageSpread media={media} favorites={userState.favorites} /> : null}
      encoreTicket={homePage
        ? <EncoreTicket user={user} featuredId={selected?.id ?? null} /> : null}
      mode={mode}
      initialMedia={items}
      feedMedia={feedItems.map(enrich)}
      serverPaging={{ total: pageResult.total, libraryTotal, pageSize }}
      facets={{ persons, tags: tags.map(t => t.name) }}
      continueWatching={continueWatching}
      feed={feed}
      stageOptions={stageOptions}
      comparisons={comparisons}
      openComparison={Boolean(stage && alternatives.length)}
      initialComparison={initialComparison}
      initialFilter={filter}
      initialPage={pageResult.page}
    />
  );
}
