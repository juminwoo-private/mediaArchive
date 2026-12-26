import { prisma } from "@/lib/prisma";
import MediaGrid from "@/components/MediaGrid";
import EncoreTicket from "@/components/EncoreTicket";
import StageSpread from "@/components/StageSpread";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { BINDER_PAGE_SIZE, parseLibraryFilter, toLibraryQuery, type SearchParamsRecord } from "@/lib/media-filter";
import { getSessionUser } from "@/lib/api-auth";
import { getUserMediaState, progressRatio, recentWatchWhere, RESUME_MIN_SEC, watchState } from "@/lib/library-data";
import { followedArtistIds } from "@/lib/artist-follow";
import { shouldAutoShowArtistOnboarding } from "@/lib/artist-onboarding";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { archiveDay, buildHomeFeed, homeDaypart } from "@/lib/home-feed";
import { getHomePreferences } from "@/lib/home-preferences-store";
import { archiveBrowsePreferences, DEFAULT_HOME_PREFERENCES, type HomeSection } from "@/lib/home-preferences";
import { getHomeMemories } from "@/lib/home-memory";
import { featuredMusic } from "@/lib/featured-caption";
import { correspondingStageScene, prepareStageTiming, relatedStages } from "@/lib/stage-preview";
import { scenePreviewPoints } from "@/lib/highlight";
import { ensureMarkerSchema } from "@/lib/media-markers";
import { libraryItemDbSelect, queryLibrary, toLibraryItem } from "@/lib/library-query";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import { getContinueDismissals, getVisibleWatchLaterIds, getWatchLaterAutoRemove } from "@/lib/watch-shelf";

export const dynamic = "force-dynamic";

// 홈 상단 "이어서 보기"에 보여줄 최대 개수
const CONTINUE_WATCHING_LIMIT = 8;

export default async function LibraryPage({ searchParams, mode = "discover", browseArchive = false }: {
  searchParams: Promise<SearchParamsRecord>;
  mode?: "discover" | "library";
  browseArchive?: boolean;
}) {
  const [params, user] = await Promise.all([searchParams, getSessionUser(), ensureMarkerSchema()]);
  const filter = parseLibraryFilter(params);
  const requestedPage = Number.parseInt(String(params.page ?? "1"), 10) || 1;
  const requestedSize = Number(params.size);
  const binderSize = mode === "library" && requestedSize === BINDER_PAGE_SIZE;
  const explicitSize = binderSize || [24, 48, 96].includes(requestedSize);
  const pageSize = explicitSize ? requestedSize : 24;
  const hasFilter = Boolean(toLibraryQuery(filter));
  const mayShowHome = mode === "discover" && !hasFilter;
  const requestedStage = mode === "discover" && !browseArchive && typeof params.stage === "string" ? params.stage : null;
  const [pageResult, filteredLibraryTotal, persons, tags, savedPreferences] = await Promise.all([
    queryLibrary(filter, user, requestedPage, pageSize, {
      homeSample: mayShowHome ? (requestedStage ? "all-pages" : "first-page") : undefined,
    }),
    hasFilter ? prisma.media.count({ where: visibleMediaWhere(user) }) : Promise.resolve(null),
    prisma.person.findMany({
      where: { medias: { some: visibleMediaWhere(user) } },
      select: {
        id: true,
        name: true,
        profileImage: true,
        _count: { select: { medias: { where: visibleMediaWhere(user) } } },
        medias: {
          where: { AND: [visibleMediaWhere(user), { thumbnailPath: { not: null } }, { thumbnailPath: { not: "" } }] },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 1,
          select: { id: true, thumbnailPath: true },
        },
      },
      orderBy: { name: "asc" },
    }),
    prisma.tag.findMany({
      where: { medias: { some: { media: visibleMediaWhere(user) } } },
      select: {
        name: true,
        _count: { select: { medias: { where: { media: visibleMediaWhere(user) } } } },
      },
      orderBy: { name: "asc" },
    }),
    mayShowHome ? getHomePreferences(user?.id) : DEFAULT_HOME_PREFERENCES,
  ]);
  const media = pageResult.homeSample ?? [];
  const libraryTotal = filteredLibraryTotal ?? pageResult.total;
  const homePage = mayShowHome && pageResult.page === 1 && media.length > 0;
  const now = new Date();
  const homePreferences = browseArchive ? archiveBrowsePreferences(savedPreferences) : savedPreferences;
  const showSection = (section: HomeSection) => homePage && !homePreferences.hidden.includes(section);
  const historyQuery = {
    orderBy: [{ updatedAt: "desc" as const }, { mediaId: "asc" as const }],
    take: Math.min(homePreferences.count, CONTINUE_WATCHING_LIMIT),
    include: { media: { select: libraryItemDbSelect } },
  };
  const shelfUser = showSection("continue") ? user : null;
  const recentWhere = { media: visibleMediaWhere(user), userId: user?.id, ...recentWatchWhere };
  const [homeMemories, resume, recentlyWatched, savedIds, autoRemove] = await Promise.all([
    showSection("memories") ? getHomeMemories(user, now) : [],
    shelfUser ? getContinueDismissals(shelfUser.id).then(dismissed => prisma.watchProgress.findMany({
      ...historyQuery,
      where: {
        userId: shelfUser.id, completed: false, position: { gte: RESUME_MIN_SEC }, duration: { gt: 0 },
        media: visibleMediaWhere(shelfUser), mediaId: { notIn: dismissed },
      },
    })) : [],
    shelfUser ? prisma.watchProgress.findMany({ ...historyQuery, where: recentWhere }) : [],
    shelfUser ? getVisibleWatchLaterIds(shelfUser).then(ids => ids.slice(0, historyQuery.take)) : [],
    shelfUser ? getWatchLaterAutoRemove(shelfUser.id) : false,
  ]);
  const savedRows = savedIds.length ? await prisma.media.findMany({
    where: { id: { in: savedIds }, AND: visibleMediaWhere(shelfUser) }, select: libraryItemDbSelect,
  }) : [];
  const savedById = new Map(savedRows.map(m => [m.id, toLibraryItem(m)]));

  const pinnedArtist = (showSection("person") || showSection("hero")) && persons.find(person => person.id === homePreferences.artistId);
  const pinnedVideos = pinnedArtist ? await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { personId: pinnedArtist.id }] },
    select: libraryItemDbSelect,
    take: homePreferences.count + 1,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  }).then(rows => rows.map(toLibraryItem)) : [];
  const [followedIds, autoShowOnboarding] = homePage && user
    ? await Promise.all([
        followedArtistIds(user.id),
        !browseArchive && !requestedStage ? shouldAutoShowArtistOnboarding(user.id, persons.length) : Promise.resolve(false),
      ])
    : [[], false];
  const hasFollowedHeroThumb = followedIds.length > 0 && media.some(
    item => item.thumbnailPath && item.person?.id && followedIds.includes(item.person.id),
  );
  const followedHeroVideos = showSection("hero") && followedIds.length > 0 && !hasFollowedHeroThumb
    ? await prisma.media.findMany({
        where: {
          AND: [
            visibleMediaWhere(user),
            { personId: { in: followedIds }, thumbnailPath: { not: null } },
            { thumbnailPath: { not: "" } },
          ],
        },
        select: libraryItemDbSelect,
        take: 12,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      }).then(rows => rows.map(toLibraryItem))
    : [];
  const stage = requestedStage ? media.find(item => item.id === requestedStage) ?? await prisma.media.findFirst({
    where: { AND: [visibleMediaWhere(user), { id: requestedStage }] }, select: libraryItemDbSelect,
  }).then(row => (row ? toLibraryItem(row) : null)) : null;
  const loadedIds = new Set([
    ...pageResult.items.map(item => item.id), ...media.map(item => item.id),
    ...pinnedVideos.map(item => item.id), ...followedHeroVideos.map(item => item.id),
    ...resume.map(item => item.mediaId), ...recentlyWatched.map(item => item.mediaId),
    ...savedIds,
    ...(stage ? [stage.id] : []),
  ]);
  const homeState = await getUserMediaState(user?.id ?? null, { mediaIds: [...loadedIds], includeWatchLater: true });
  const feedPool = [...new Map([...media, ...pinnedVideos, ...followedHeroVideos].map(item => [item.id, item])).values()];
  const feed = buildHomeFeed(
    feedPool,
    homeState.favorites,
    homeState.progress,
    Boolean(user),
    now,
    homePreferences.count,
    homePreferences.hidden,
    { pinnedArtistId: homePreferences.artistId || null, followedArtistIds: followedIds },
  );
  const selected = stage ?? (showSection("hero") ? feedPool.find(item => item.id === feed.featuredId) : undefined);
  const seeds = [...(filter.q ? pageResult.items : []), ...(selected ? [selected] : [])];
  const terms = new Set<string>();
  for (const item of seeds) {
    const song = featuredMusic(item.title, item.memo).song;
    const term = song?.match(/[\p{L}\p{N}]+/gu)?.sort((a, b) => b.length - a.length)[0];
    if (term) terms.add(term);
  }
  const termList = [...terms].slice(0, 12);
  const candidates = termList.length ? await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { OR: termList.flatMap(term => [
      { title: { contains: term } }, { memo: { contains: term } },
    ]) }] },
    select: libraryItemDbSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 80,
  }).then(rows => rows.map(toLibraryItem)) : [];
  const comparisons: { id: string; label: string }[] = [];
  const grouped = new Set<string>();
  for (const item of filter.q ? pageResult.items : []) {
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
  if (showSection("person") && pinnedArtist && pinnedVideos.length) {
    feed.rows = feed.rows.filter(row => row.kind !== "person");
    const withoutFeatured = homePreferences.hidden.includes("hero") ? pinnedVideos : pinnedVideos.filter(item => item.id !== feed.featuredId);
    feed.rows.push({
      kind: "person",
      title: `${pinnedArtist.name} 모아보기`,
      ids: (withoutFeatured.length ? withoutFeatured : pinnedVideos).slice(0, homePreferences.count).map(item => item.id),
    });
  }
  const comparisonPool = [...new Map((stage ? [...candidates, ...media] : [...media, ...candidates]).map(item => [item.id, item])).values()];
  const alternatives = selected ? relatedStages(selected, comparisonPool) : [];
  const feedItems = [...new Map([...media, ...(stage ? [stage] : []), ...alternatives, ...pinnedVideos, ...followedHeroVideos].map(item => [item.id, item])).values()];
  const [alternativeState, timings] = await Promise.all([
    getUserMediaState(user?.id ?? null, { mediaIds: alternatives.filter(item => !loadedIds.has(item.id)).map(item => item.id), includeWatchLater: true }),
    selected && alternatives.length ? prisma.media.findMany({
      where: { AND: [visibleMediaWhere(user), { id: { in: [selected.id, ...alternatives.map(item => item.id)] } }] },
      select: { id: true, lyrics: true, lyricsOffsetMs: true, markers: { select: { label: true, startSec: true, endSec: true } } },
    }) : [],
  ]);
  const enrich = (m: (typeof pageResult.items)[number]) => {
    const progress = homeState.progress.get(m.id) ?? alternativeState.progress.get(m.id);
    return {
      ...m,
      isFavorite: homeState.favorites.has(m.id) || alternativeState.favorites.has(m.id),
      progress: progressRatio(progress),
      ...(user && { watchState: watchState(progress) }),
      ...(user && m.type === "VIDEO" && { watchLater: homeState.watchLater.has(m.id) || alternativeState.watchLater.has(m.id) }),
    };
  };
  const watchShelf = shelfUser ? {
    items: {
      continue: resume.map(p => ({ ...enrich(toLibraryItem(p.media)), position: p.position, updatedAt: p.updatedAt.toISOString() })),
      recent: recentlyWatched.map(p => ({ ...enrich(toLibraryItem(p.media)), watchDate: archiveDay(p.updatedAt) })),
      later: savedIds.flatMap(id => {
        const row = savedById.get(id);
        return row ? [enrich(row)] : [];
      }),
    },
    autoRemove,
  } : null;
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
  let lookbookTeaser: { id: string; mediaId: string; title: string; personName: string | null; outfitCount: number } | null = null;
  if (showSection("curation")) {
    await ensureOutfitSchema();
    const [latestOutfit, outfitCount] = await Promise.all([
      prisma.mediaOutfit.findFirst({
        where: { media: { AND: [visibleMediaWhere(user), { type: "VIDEO" }] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, mediaId: true, media: { select: { title: true, person: { select: { name: true } } } } },
      }),
      prisma.mediaOutfit.count({ where: { media: { AND: [visibleMediaWhere(user), { type: "VIDEO" }] } } }),
    ]);
    if (latestOutfit) {
      lookbookTeaser = {
        id: latestOutfit.id,
        mediaId: latestOutfit.mediaId,
        title: latestOutfit.media.title,
        personName: latestOutfit.media.person?.name ?? null,
        outfitCount,
      };
    }
  }
  const gachaPool = showSection("curation")
    ? media
      .filter(item => item.type === "VIDEO" && Boolean(item.thumbnailPath))
      .slice(0, 24)
      .map(item => ({
        id: item.id,
        title: item.title,
        memo: item.memo,
        thumbnailPath: item.thumbnailPath,
        durationSec: item.durationSec,
        recordedAt: item.recordedAt,
        viewCount: item.viewCount,
        person: item.person ? { id: item.person.id, name: item.person.name } : null,
        markers: item.markers,
      }))
    : [];
  const initialMedia = pageResult.items.map(enrich);
  const enrichedPage = new Map(pageResult.items.map((item, index) => [item, initialMedia[index]]));
  return (
    <MediaGrid
      browseArchive={browseArchive}
      stageSpread={showSection("stages") && !stage ? <StageSpread media={media.filter(item => !item.isExternal)} favorites={homeState.favorites} /> : null}
      encoreTicket={showSection("hero") && selected
        ? <EncoreTicket user={user} featuredId={selected?.id ?? null} /> : null}
      gachaPool={gachaPool}
      lookbookTeaser={lookbookTeaser}
      homePreferences={homePreferences}
      homeMemories={homeMemories}
      featuredPeriod={stage ? null : homeDaypart(now).label}
      mode={mode}
      initialMedia={initialMedia}
      feedMedia={feedItems.map(item => enrichedPage.get(item) ?? enrich(item))}
      serverPaging={{ total: pageResult.total, libraryTotal, pageSize, explicitSize }}
      facets={{
        persons: persons.map(p => ({
          id: p.id, name: p.name, count: p._count.medias, photo: personImageSrc(p),
          thumbnail: p.medias[0] ? getThumbnailSrc(p.medias[0].id, p.medias[0].thumbnailPath) : null,
        })),
        tags: tags.map(t => ({ name: t.name, count: t._count.medias })),
      }}
      watchShelf={watchShelf}
      feed={feed}
      stageOptions={stageOptions}
      comparisons={comparisons}
      openComparison={Boolean(stage && alternatives.length)}
      initialComparison={initialComparison}
      initialFilter={filter}
      initialPage={pageResult.page}
      artistOnboarding={homePage && user ? { autoShow: autoShowOnboarding, followedIds } : undefined}
    />
  );
}
