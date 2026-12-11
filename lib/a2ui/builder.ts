import type { A2uiMessage } from "@a2ui/web_core/v0_9";
import { formatDuration } from "../format-media";
import {
  DEFAULT_SORT,
  EMPTY_FILTER,
  RESOLUTION_FILTERS,
  SORT_OPTIONS,
  SOURCE_FILTERS,
  WATCH_STATES,
  toLibraryQuery,
  type LibraryFilter,
} from "../media-filter";
import {
  CURATOR_CATALOG_ID,
  CURATOR_PLAYLIST_MAX_ITEMS,
  type CuratorEngine,
  type CuratorFilterChip,
  type CuratorKpiItem,
  type CuratorLookbookEntry,
  type CuratorMediaItem,
  type CuratorMode,
  type CuratorPlaylistState,
  type CuratorQuickActions,
  type CuratorSummaryData,
} from "./schema";

export interface BuildCuratorMessagesInput {
  surfaceId: string;
  includeCreateSurface: boolean;
  prompt: string;
  summary: string;
  engine: CuratorEngine;
  mode?: CuratorMode;
  filter: LibraryFilter;
  total: number;
  items: CuratorMediaItem[];
  lookbookEntries?: CuratorLookbookEntry[];
  playlistMediaIds: string[];
  wantsPlaylistDraft: boolean;
  suggestedPlaylistName: string;
  topPersons: string[];
  topTags: string[];
  isLoggedIn?: boolean;
}

export function buildActiveFilterLabels(filter: LibraryFilter, mode: CuratorMode = "media"): string[] {
  const labels: string[] = [];
  if (mode === "lookbook") labels.push("무대 룩북 묶음");
  if (filter.person) labels.push(`인물: ${filter.person}`);
  if (filter.tag) labels.push(`태그: #${filter.tag}`);
  if (filter.days) labels.push(`최근 ${filter.days}일`);
  if (filter.fav) labels.push("즐겨찾기");
  if (filter.watched) {
    const found = WATCH_STATES.find(w => w.value === filter.watched)?.label;
    if (found) labels.push(found);
  }
  if (filter.res) {
    const found = RESOLUTION_FILTERS.find(r => r.value === filter.res)?.label;
    if (found) labels.push(found);
  }
  if (filter.source) {
    const found = SOURCE_FILTERS.find(s => s.value === filter.source)?.label;
    if (found) labels.push(found);
  }
  if (filter.q) labels.push(`검색: ${filter.q}`);
  if (filter.sort !== DEFAULT_SORT) {
    const found = SORT_OPTIONS.find(s => s.value === filter.sort)?.label;
    if (found) labels.push(found);
  }
  return labels;
}

export function buildFilterChips(
  filter: LibraryFilter,
  facets: { topPersons: string[]; topTags: string[]; isLoggedIn?: boolean; mode?: CuratorMode },
  isEmpty: boolean,
): CuratorFilterChip[] {
  const isLoggedIn = facets.isLoggedIn ?? true;
  const mode: CuratorMode = facets.mode ?? "media";

  if (isEmpty) {
    const relaxChips: CuratorFilterChip[] = [];
    if (mode === "lookbook") {
      relaxChips.push({
        id: "switch-media-mode",
        label: "일반 영상으로 보기",
        active: false,
        patch: {},
        mode: "media",
      });
    }
    if (filter.res) relaxChips.push({ id: "relax-res", label: "화질 제한 해제", active: false, patch: { res: "" } });
    if (filter.watched) relaxChips.push({ id: "relax-watched", label: "시청 상태 해제", active: false, patch: { watched: "" } });
    if (filter.fav) relaxChips.push({ id: "relax-fav", label: "즐겨찾기 제한 해제", active: false, patch: { fav: false } });
    if (filter.days) relaxChips.push({ id: "relax-days", label: "기간 제한 해제", active: false, patch: { days: 0 } });
    if (filter.source) relaxChips.push({ id: "relax-source", label: "저장 방식 해제", active: false, patch: { source: "" } });
    if (filter.tag) relaxChips.push({ id: "relax-tag", label: `#${filter.tag} 해제`, active: false, patch: { tag: "" } });
    if (filter.person) relaxChips.push({ id: "relax-person", label: `${filter.person} 해제`, active: false, patch: { person: "" } });
    if (filter.q) relaxChips.push({ id: "relax-q", label: `검색어 "${filter.q}" 해제`, active: false, patch: { q: "" } });
    relaxChips.push({ id: "reset-all", label: "전체 조건 초기화", active: false, patch: { ...EMPTY_FILTER }, mode });
    return relaxChips;
  }

  const chips: CuratorFilterChip[] = [
    {
      id: "toggle-lookbook",
      label: "무대 룩북 묶음",
      active: mode === "lookbook",
      patch: {},
      mode: mode === "lookbook" ? "media" : "lookbook",
    },
    ...(isLoggedIn ? [
      {
        id: "toggle-unwatched",
        label: "안 본 것만",
        active: filter.watched === "unwatched",
        patch: { watched: filter.watched === "unwatched" ? "" : "unwatched" } satisfies Partial<LibraryFilter>,
      },
      {
        id: "toggle-fav",
        label: "즐겨찾기",
        active: filter.fav,
        patch: { fav: !filter.fav } satisfies Partial<LibraryFilter>,
      },
    ] : []),
    {
      id: "toggle-popular",
      label: "인기순",
      active: filter.sort === "viewCount_desc",
      patch: { sort: filter.sort === "viewCount_desc" ? DEFAULT_SORT : "viewCount_desc" },
    },
    {
      id: "toggle-4k",
      label: "4K 이상",
      active: filter.res === "uhd",
      patch: { res: filter.res === "uhd" ? "" : "uhd" },
    },
    {
      id: "toggle-link",
      label: "링크 전용",
      active: filter.source === "link",
      patch: { source: filter.source === "link" ? "" : "link" },
    },
  ];

  for (const person of facets.topPersons.slice(0, 2)) {
    chips.push({
      id: `person-${person}`,
      label: person,
      active: filter.person === person,
      patch: { person: filter.person === person ? "" : person },
    });
  }

  for (const tag of facets.topTags.slice(0, 2)) {
    chips.push({
      id: `tag-${tag}`,
      label: `#${tag}`,
      active: filter.tag === tag,
      patch: { tag: filter.tag === tag ? "" : tag },
    });
  }

  if (buildActiveFilterLabels(filter, mode).length > 0) {
    chips.push({
      id: "reset-all",
      label: "조건 초기화",
      active: false,
      patch: { ...EMPTY_FILTER },
      mode,
    });
  }

  return chips;
}

function buildKpis(
  total: number,
  items: CuratorMediaItem[],
  filter: LibraryFilter,
  mode: CuratorMode,
  lookbookEntries: CuratorLookbookEntry[],
): CuratorKpiItem[] {
  if (mode === "lookbook") {
    const productCount = lookbookEntries.reduce((sum, entry) => sum + entry.products.length, 0);
    const linkedMediaCount = new Set(lookbookEntries.map(entry => entry.mediaId)).size;
    const relatedCount = new Set(lookbookEntries.flatMap(entry => entry.relatedMedia.map(r => r.id))).size;
    const topPersonName = filter.person || lookbookEntries.find(e => e.media.person?.name)?.media.person?.name || "전체";
    return [
      { label: "저장된 착장", value: `${total.toLocaleString()}건`, hint: `표시 ${lookbookEntries.length}건` },
      { label: "연결 영상", value: `${linkedMediaCount}편`, hint: `관련 ${relatedCount}편` },
      { label: "중심 인물", value: topPersonName },
      { label: "착장 아이템", value: `${productCount}개` },
    ];
  }

  const totalSec = items.reduce((sum, item) => sum + (item.durationSec ?? 0), 0);
  const topPersonName = filter.person || items.find(i => i.person?.name)?.person?.name || "전체";
  const tagCounts = new Map<string, number>();
  for (const item of items) {
    for (const t of item.tags ?? []) {
      tagCounts.set(t.tag.name, (tagCounts.get(t.tag.name) ?? 0) + 1);
    }
  }
  const topTag = filter.tag || [...tagCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "없음";

  return [
    { label: "일치 영상", value: `${total.toLocaleString()}편`, hint: `표시 ${items.length}편` },
    { label: "재생시간 합계", value: totalSec > 0 ? formatDuration(totalSec) : "-", hint: "현재 목록 기준" },
    { label: "중심 인물", value: topPersonName },
    { label: "주요 태그", value: topTag === "없음" ? "전체" : `#${topTag}` },
  ];
}

/** DB에서 조회한 결과를 표준 A2UI v0.9 메시지 시퀀스로 조립한다. */
export function buildCuratorMessages(input: BuildCuratorMessagesInput): A2uiMessage[] {
  const mode: CuratorMode = input.mode ?? "media";
  const lookbookEntries = input.lookbookEntries ?? [];
  const listQuery = toLibraryQuery(input.filter);
  const activeLabels = buildActiveFilterLabels(input.filter, mode);
  const isLoggedIn = input.isLoggedIn ?? true;
  const authFilterBlocked = !isLoggedIn && Boolean(input.filter.fav || input.filter.watched);
  const isEmpty = mode === "lookbook" ? lookbookEntries.length === 0 : input.items.length === 0;

  const filterChips = buildFilterChips(
    input.filter,
    { topPersons: input.topPersons, topTags: input.topTags, isLoggedIn, mode },
    isEmpty,
  );

  const summaryData: CuratorSummaryData = {
    prompt: input.prompt,
    summary: authFilterBlocked
      ? `${input.summary} 즐겨찾기 및 시청 기록 필터는 로그인 후 사용할 수 있습니다.`
      : isEmpty
        ? mode === "lookbook"
          ? "조건에 맞는 저장된 무대 룩북 착장이 없습니다. 영상 재생 화면의 착장 패널에서 장면을 저장하거나, 아래 칩으로 일반 영상 검색으로 전환해 보세요."
          : `${input.summary} 다만 현재 조건에 맞는 영상이 없어 완화 옵션을 제안합니다.`
        : input.summary,
    engine: input.engine,
    total: input.total,
    activeLabels,
  };

  const kpis = buildKpis(input.total, input.items, input.filter, mode, lookbookEntries);
  const cappedIds = input.playlistMediaIds.slice(0, CURATOR_PLAYLIST_MAX_ITEMS);
  const playlist: CuratorPlaylistState = {
    status: "idle",
    suggestedName: input.suggestedPlaylistName,
    mediaIds: cappedIds,
  };
  const randomIds = mode === "lookbook"
    ? [...new Set(lookbookEntries.map(e => e.mediaId))]
    : input.items.map(i => i.id);
  const quickActions: CuratorQuickActions = {
    libraryHref: mode === "lookbook" ? "/lookbook" : `/library${listQuery}`,
    firstPlayHref: mode === "lookbook"
      ? lookbookEntries[0]?.playAtHref
      : input.items[0] ? `/play/${input.items[0].id}${listQuery}` : undefined,
    randomPlayIds: randomIds,
    listQuery,
  };

  const mainContentId = mode === "lookbook" ? "lookbook" : "grid";
  const rootChildren = isEmpty
    ? ["summary", "filters"]
    : input.wantsPlaylistDraft
      ? ["summary", "kpis", "filters", "playlist", "actions", mainContentId]
      : ["summary", "kpis", "filters", "actions", mainContentId, "playlist"];

  const components: Record<string, unknown>[] = [
    {
      id: "root",
      component: "CuratorLayout",
      children: rootChildren,
    },
    {
      id: "summary",
      component: "SummaryBanner",
      data: { path: "/summary" },
    },
    {
      id: "filters",
      component: "FilterChipBar",
      chips: { path: "/filterChips" },
      currentFilter: { path: "/activeFilter" },
      prompt: { path: "/summary/prompt" },
      mode: { path: "/mode" },
    },
  ];

  if (!isEmpty) {
    components.push(
      {
        id: "kpis",
        component: "KpiStrip",
        items: { path: "/kpis" },
      },
      {
        id: "actions",
        component: "QuickActionRow",
        actions: { path: "/quickActions" },
      },
      mode === "lookbook"
        ? {
            id: "lookbook",
            component: "LookbookBundleList",
            entries: { path: "/lookbookEntries" },
            listQuery: { path: "/listQuery" },
          }
        : {
            id: "grid",
            component: "MediaCardGrid",
            items: { path: "/items" },
            listQuery: { path: "/listQuery" },
          },
      {
        id: "playlist",
        component: "PlaylistDraftCard",
        playlist: { path: "/playlist" },
      },
    );
  }

  const messages: A2uiMessage[] = [];
  if (input.includeCreateSurface) {
    messages.push({
      version: "v0.9",
      createSurface: {
        surfaceId: input.surfaceId,
        catalogId: CURATOR_CATALOG_ID,
        sendDataModel: false,
      },
    });
  }

  messages.push(
    {
      version: "v0.9",
      updateComponents: {
        surfaceId: input.surfaceId,
        components,
      },
    },
    {
      version: "v0.9",
      updateDataModel: {
        surfaceId: input.surfaceId,
        path: "/",
        value: {
          mode,
          summary: summaryData,
          kpis,
          filterChips,
          activeFilter: input.filter,
          items: input.items,
          lookbookEntries,
          listQuery,
          quickActions,
          playlist,
        },
      },
    },
  );

  return messages;
}

/** 플레이리스트 생성 결과를 기존 서피스의 `/playlist` 모델에만 부분 반영한다. */
export function buildPlaylistUpdateMessages(surfaceId: string, playlist: CuratorPlaylistState): A2uiMessage[] {
  return [
    {
      version: "v0.9",
      updateDataModel: {
        surfaceId,
        path: "/playlist",
        value: playlist,
      },
    },
  ];
}
