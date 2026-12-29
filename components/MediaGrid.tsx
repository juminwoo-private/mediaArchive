"use client";

import { useCallback, useState, useMemo, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import LoginLink from "@/components/LoginLink";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import MediaCard from "@/components/MediaCard";
import type { GachaItem } from "@/components/BlindPackGacha";
import WatchShelf from "@/components/WatchShelf";
import PersonStories, { type PersonStory } from "@/components/PersonStories";
import PersonThumbnail from "@/components/PersonThumbnail";
import HomeHero from "@/components/HomeHero";
import FollowedStages from "@/components/FollowedStages";
import QuestJournal from "@/components/QuestJournal";
import VisitSummary from "@/components/VisitSummary";
import type { StageOption } from "@/lib/stage-preview";
import SubtitleSearch from "@/components/SubtitleSearch";
import LibraryViewSheet from "@/components/LibraryViewSheet";
import { MediaCardSkeletons } from "@/components/LibrarySkeleton";
import MediaRow from "@/components/MediaRow";
import Icon, { type IconName } from "@/components/Icon";
import type { MindmapMediaItem } from "@/lib/mindmap-layout";
import { useSession } from "@/app/providers";
import { GUEST_VISIT_OWNER, useNewSince } from "@/lib/use-new-since";
import type { HomeFeed } from "@/lib/home-feed";
import { BINDER_PAGE_SIZE, DEFAULT_SORT, SORT_OPTIONS, RESOLUTION_FILTERS, SOURCE_FILTERS, WATCH_STATES, filterAndSortMedia, findMatchedMarker, parseLibraryFilter, toLibraryQuery, type LibraryFilter, type ResolutionFilter, type SceneMarker, type SortValue, type SourceFilter, type WatchState } from "@/lib/media-filter";
import { useSavedFilters } from "@/lib/saved-filters";
import { GRID_SIZES, PAGE_SIZES, VIEW_MODES, useLibraryView, type LibraryView } from "@/lib/library-view";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import HomePreferencesControl from "@/components/HomePreferencesControl";
import HomeMemories from "@/components/HomeMemories";
import ArtistOnboardingCard from "@/components/ArtistOnboardingCard";
import type { HomeMemory } from "@/lib/home-memory";
import { DEFAULT_HOME_PREFERENCES, type HomePreferences, type HomeSection } from "@/lib/home-preferences";
import { useMediaAvailability, type UnavailableMedia } from "@/lib/use-media-availability";
import { useNearViewport } from "@/lib/use-near-viewport";
import { PHONE_WIDTH, useMediaQuery } from "@/lib/use-media-query";
import { libraryPagingQuery } from "@/lib/library-navigation";
import homeStyles from "./HomeArchive.module.css";

function ViewLoading() {
  return <p role="status" className="collection-section-note">보기를 불러오는 중…</p>;
}

const BinderView = dynamic(() => import("@/components/BinderView"), { loading: ViewLoading });
const MediaTable = dynamic(() => import("@/components/MediaTable"), { loading: ViewLoading });
const RadialMindmap = dynamic(() => import("@/components/RadialMindmap"), { loading: ViewLoading });
const BlindPackGacha = dynamic(() => import("@/components/BlindPackGacha"), { loading: ViewLoading });
const ColorMoodExplorer = dynamic(() => import("@/components/ColorMoodExplorer"), { loading: ViewLoading });
const BulkActionBar = dynamic(() => import("@/components/BulkActionBar"));

const VISIBLE_FILTER_CHIPS = 8;
// 첫 줄(데스크톱 4열) 썸네일은 LCP 후보라 지연 로딩하지 않음
const EAGER_CARD_COUNT = 4;

// 지난 방문 이후 추가된 영상인지 (since가 null이면 첫 방문이라 NEW를 표시하지 않음)
const isAddedSince = (m: { createdAt: string | Date }, since: number | null) =>
  since !== null && new Date(m.createdAt).getTime() > since;

// 인덱스 탭 "새로 추가"가 보여 주는 기간(일)
const NEW_TAB_DAYS = 30;
const DENSITY_PRESETS = [
  { id: "roomy", label: "넓은 카드", view: { mode: "grid", size: "large", pageSize: 24 } },
  { id: "standard", label: "일반 카드", view: { mode: "grid", size: "medium", pageSize: 24 } },
  { id: "compact", label: "촘촘한 카드", view: { mode: "grid", size: "small", pageSize: 48 } },
  { id: "details", label: "정보 중심", view: { mode: "table", pageSize: 96 } },
] as const satisfies { id: string; label: string; view: Partial<LibraryView> & Pick<LibraryView, "pageSize"> }[];

function sameCoverPixels(first?: Uint8ClampedArray | null, second?: Uint8ClampedArray | null) {
  if (!first || !second) return false;
  let difference = 0;
  for (let i = 0; i < first.length; i += 4) {
    difference += Math.abs(first[i] - second[i]) + Math.abs(first[i + 1] - second[i + 1]) + Math.abs(first[i + 2] - second[i + 2]);
  }
  return difference / (first.length / 4 * 3) <= 5;
}

function toMindmapItem(m: MediaItem, newSinceVal: number | null): MindmapMediaItem {
  return {
    id: m.id,
    title: m.title,
    memo: m.memo,
    thumbnailPath: m.thumbnailPath,
    durationSec: m.durationSec,
    height: m.height,
    viewCount: m.viewCount,
    person: m.person?.id ? { id: m.person.id, name: m.person.name, profileImage: m.person.profileImage } : null,
    tags: m.tags?.map(t => t.tag.name) ?? [],
    hasNew: isAddedSince(m, newSinceVal),
  };
}

function LibraryMindmapSection({
  filterQuery,
  fallbackItems,
  fallbackTotal,
  selectedPersonId,
  listQuery,
  onFilterPerson,
  onFilterTag,
}: {
  filterQuery: string;
  fallbackItems: MindmapMediaItem[];
  fallbackTotal: number;
  selectedPersonId: string | null;
  listQuery: string;
  onFilterPerson: (name: string) => void;
  onFilterTag: (tag: string) => void;
}) {
  const [loaded, setLoaded] = useState<{ query: string; total: number; items: MindmapMediaItem[] } | null>(null);
  const [errorQuery, setErrorQuery] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/library/mindmap${filterQuery}`, { signal: controller.signal })
      .then(response => (response.ok ? response.json() : Promise.reject(new Error("mindmap"))))
      .then((data: { total?: number; items?: MindmapMediaItem[] }) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(data.items)) {
          setErrorQuery(null);
          setLoaded({
            query: filterQuery,
            total: typeof data.total === "number" ? data.total : data.items.length,
            items: data.items,
          });
        } else {
          setErrorQuery(filterQuery);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setErrorQuery(filterQuery);
      });
    return () => controller.abort();
  }, [filterQuery]);

  const hasLoaded = loaded?.query === filterQuery;
  const hasFailed = errorQuery === filterQuery;
  const currentItems = hasLoaded ? loaded.items : fallbackItems;
  const currentTotal = hasLoaded ? loaded.total : fallbackTotal;
  const isLoading = !hasLoaded && !hasFailed;

  return (
    <RadialMindmap
      items={currentItems}
      totalVideos={currentTotal}
      initialFocusId={selectedPersonId}
      listQuery={listQuery}
      loading={isLoading}
      allowGroupSwitch
      onFilterPerson={onFilterPerson}
      onFilterTag={onFilterTag}
    />
  );
}

interface MediaItem {
  id: string;
  title: string;
  thumbnailPath?: string | null;
  sourceUrl?: string | null;
  createdAt: string | Date;
  person?: { id: string; name: string; profileImage?: string | null } | null;
  tags?: { tagId: string; tag: { name: string } }[];
  memo?: string | null;
  recordedAt?: string | Date | null;
  viewCount: number;
  durationSec?: number | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
  isFavorite?: boolean;
  watchLater?: boolean;
  progress?: number;
  watchState?: WatchState;
  userId?: string | null;
  isHidden?: boolean;
  isExternal?: boolean;
  fileAvailability?: UnavailableMedia;
  isNas?: boolean;
  backupComplete?: boolean;
  _count?: { comments: number };
  markers?: SceneMarker[];
}

interface FilterRowProps {
  label: string;
  icon: IconName;
  items: string[];
  selected: string;
  onSelect: (value: string) => void;
  /** 칩이 많을 때만 쓰는 펼치기 상태 */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  format?: (value: string) => string;
  counts?: Map<string, number>;
  renderAvatar?: (value: string) => React.ReactNode;
}

// 인물·태그·시청 상태 필터가 같은 모양이므로 한 컴포넌트로 렌더링
function FilterRow({ label, icon, items, selected, onSelect, expanded = false, onToggleExpanded, format = v => v, counts, renderAvatar }: FilterRowProps) {
  const visible = expanded ? items : items.slice(0, VISIBLE_FILTER_CHIPS);
  return (
    <div className="filter-row" role="group" aria-label={`${label} 필터`}>
      <span className="filter-label">
        <Icon name={icon} size={14} />
        {label}
      </span>
      <div className="filter-chips">
        {visible.map(item => {
          const count = counts?.get(item);
          return (
            <button
              key={item}
              type="button"
              className="chip"
              aria-pressed={selected === item}
              onClick={() => onSelect(selected === item ? "" : item)}
            >
              {renderAvatar?.(item)}
              <span>{format(item)}</span>
              {count !== undefined && <span className="chip-count">{count.toLocaleString()}</span>}
            </button>
          );
        })}
        {items.length > VISIBLE_FILTER_CHIPS && (
          <button type="button" className="chip chip-more" onClick={onToggleExpanded} aria-expanded={expanded}>
            {expanded ? <>접기 <Icon name="chevronUp" size={14} /></> : `+${items.length - VISIBLE_FILTER_CHIPS} 더보기`}
          </button>
        )}
      </div>
    </div>
  );
}

interface MediaGridProps {
  browseArchive?: boolean;
  watchShelf?: React.ComponentProps<typeof WatchShelf> | null;
  homePreferences?: HomePreferences;
  homeMemories?: HomeMemory[];
  featuredPeriod?: string | null;
  encoreTicket?: React.ReactNode;
  stageSpread?: React.ReactNode;
  gachaPool?: GachaItem[];
  lookbookTeaser?: { id: string; mediaId: string; title: string; personName: string | null; outfitCount: number } | null;
  initialComparison?: { stageId?: string; start?: number };
  comparisons?: { id: string; label: string }[];
  openComparison?: boolean;
  stageOptions?: StageOption[];
  serverPaging?: { total: number; libraryTotal: number; pageSize: number; explicitSize?: boolean };
  facets?: { persons: { id: string; name: string; count?: number; photo?: string | null; thumbnail?: string | null }[]; tags: { name: string; count?: number }[] };
  feedMedia?: MediaItem[];
  mode?: "discover" | "library";
  initialMedia: MediaItem[];
  /** 서버에서 고른 오늘의 추천 + 가로 줄 (영상 id) */
  feed: HomeFeed;
  /** 주소(쿼리스트링)에서 읽은 초기 검색·필터·정렬 */
  initialFilter: LibraryFilter;
  initialPage: number;
  artistOnboarding?: { autoShow: boolean; followedIds: string[] };
}

export default function MediaGrid({ initialMedia, watchShelf, browseArchive = false, feed, initialFilter, initialPage, mode = "discover", serverPaging, facets, feedMedia, stageOptions = [], comparisons = [], openComparison = false, initialComparison, encoreTicket, stageSpread, gachaPool = [], lookbookTeaser = null, homePreferences = DEFAULT_HOME_PREFERENCES, homeMemories = [], featuredPeriod, artistOnboarding }: MediaGridProps) {
  const router = useRouter();
  const [navigating, startTransition] = useTransition();
  const feedSource = feedMedia ?? initialMedia;
  const session = useSession();
  const isPhone = useMediaQuery(PHONE_WIDTH);
  const [search, setSearch] = useState(initialFilter.q);
  const [showCollection, setShowCollection] = useState(false);
  const [showAlbums, setShowAlbums] = useState(false);
  const [artistSearch, setArtistSearch] = useState("");
  const albumButtonRef = useRef<HTMLButtonElement>(null);
  const closeAlbums = useCallback(() => {
    setShowAlbums(false);
    requestAnimationFrame(() => albumButtonRef.current?.focus());
  }, []);
  useEffect(() => {
    if (!showAlbums) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeAlbums();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [showAlbums, closeAlbums]);
  const albumArtists = useMemo(() => {
    const term = artistSearch.trim().toLowerCase();
    return facets?.persons.filter(p => p.name.toLowerCase().includes(term)) ?? [];
  }, [facets, artistSearch]);
  const [sortBy, setSortBy] = useState<SortValue>(initialFilter.sort);
  const [page, setPage] = useState(initialPage);
  const [personFilter, setPersonFilter] = useState(initialFilter.person);
  const [tagFilter, setTagFilter] = useState(initialFilter.tag);
  const [favOnly, setFavOnly] = useState(initialFilter.fav);
  const [watchedFilter, setWatchedFilter] = useState(initialFilter.watched);
  const [resFilter, setResFilter] = useState(initialFilter.res);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter | "">(initialFilter.source);
  const [daysFilter, setDaysFilter] = useState(initialFilter.days || 0);
  const [visitVideos, setVisitVideos] = useState(initialFilter.visitVideos);
  const [showAllPersons, setShowAllPersons] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [savingName, setSavingName] = useState<string | null>(null);
  const [removingName, setRemovingName] = useState<string | null>(null);
  const [inlineOnboardingDismissed, setInlineOnboardingDismissed] = useState(false);
  const [artistPickerOpen, setArtistPickerOpen] = useState(false);
  const [savedHomePreferences, setSavedHomePreferences] = useState<{ base: HomePreferences; value: HomePreferences } | null>(null);
  const activeHomePreferences = savedHomePreferences && savedHomePreferences.base === homePreferences
    ? savedHomePreferences.value
    : homePreferences;
  const { view, update: updateView } = useLibraryView();
  const viewMode = mode === "discover" && view.mode === "binder" ? "grid" : view.mode;
  const binder = viewMode === "binder";
  const [serverPageSize, setServerPageSize] = useState<LibraryView["pageSize"] | null>(() =>
    serverPaging?.explicitSize && serverPaging.pageSize !== BINDER_PAGE_SIZE ? serverPaging.pageSize as LibraryView["pageSize"] : null,
  );
  const pageSize = binder ? BINDER_PAGE_SIZE : serverPageSize ?? view.pageSize;
  const activeDensity = DENSITY_PRESETS.find(preset => preset.view.mode === viewMode && preset.view.pageSize === pageSize &&
    (!("size" in preset.view) || preset.view.size === view.size))?.id ?? "";
  const viewModes = VIEW_MODES.filter(option => mode === "library" || option.value !== "binder");
  const changeViewMode = (next: LibraryView["mode"]) => {
    if (binder !== (next === "binder")) setPage(1);
    updateView({ mode: next });
  };
  const changePageSize = (size: LibraryView["pageSize"]) => {
    updateView({ pageSize: size });
    setServerPageSize(size);
    setPage(1);
  };
  const changeDensity = (id: string) => {
    const preset = DENSITY_PRESETS.find(item => item.id === id);
    if (!preset) return;
    updateView(preset.view);
    changePageSize(preset.view.pageSize);
  };
  const serverQuery = toLibraryQuery(initialFilter, libraryPagingQuery(initialPage, serverPaging?.pageSize));
  const [lastServerQuery, setLastServerQuery] = useState(serverQuery);
  const [requestedQueries, setRequestedQueries] = useState<string[]>([]);

  // 메뉴·뒤로 가기 등 외부 이동은 서버 조건을 따른다. 직접 보낸 응답은
  // 요청 뒤에 더 입력한 검색어를 지우지 않도록 확인만 하고 로컬 입력을 유지한다.
  if (serverQuery !== lastServerQuery) {
    const ownRequest = requestedQueries.indexOf(serverQuery);
    setLastServerQuery(serverQuery);
    setRequestedQueries(ownRequest < 0 ? [] : requestedQueries.slice(ownRequest + 1));
    if (ownRequest < 0) {
      setSearch(initialFilter.q); setSortBy(initialFilter.sort); setPage(initialPage);
      setPersonFilter(initialFilter.person); setTagFilter(initialFilter.tag); setFavOnly(initialFilter.fav);
      setWatchedFilter(initialFilter.watched); setResFilter(initialFilter.res); setSourceFilter(initialFilter.source); setDaysFilter(initialFilter.days || 0);
      setVisitVideos(initialFilter.visitVideos);
      if (serverPaging) {
        setServerPageSize(
          serverPaging.explicitSize && serverPaging.pageSize !== BINDER_PAGE_SIZE
            ? serverPaging.pageSize as LibraryView["pageSize"]
            : null,
        );
      }
      setSelectedIds(new Set());
    }
  }
  const resultsRef = useRef<HTMLDivElement>(null);
  const newSince = useNewSince();

  // 7번: 인물·태그 목록 및 건수 수집
  const { allPersons, personCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    if (facets) {
      for (const p of facets.persons) {
        if (typeof p.count === "number") counts.set(p.name, p.count);
      }
      return { allPersons: facets.persons.map(p => p.name), personCounts: counts };
    }
    const s = new Set<string>();
    initialMedia.forEach(m => {
      if (m.person?.name) {
        s.add(m.person.name);
        counts.set(m.person.name, (counts.get(m.person.name) ?? 0) + 1);
      }
    });
    return { allPersons: Array.from(s).sort(), personCounts: counts };
  }, [initialMedia, facets]);

  const { allTags, tagCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    if (facets) {
      for (const t of facets.tags) {
        if (typeof t.count === "number") counts.set(t.name, t.count);
      }
      return { allTags: facets.tags.map(t => t.name), tagCounts: counts };
    }
    const s = new Set<string>();
    initialMedia.forEach(m => m.tags?.forEach(mt => {
      s.add(mt.tag.name);
      counts.set(mt.tag.name, (counts.get(mt.tag.name) ?? 0) + 1);
    }));
    return { allTags: Array.from(s).sort(), tagCounts: counts };
  }, [initialMedia, facets]);

  // 인물 스토리: 최근 추가순 목록이므로 처음 만나는 영상이 그 인물의 최신 영상. 새 영상이 있는 인물을 앞으로
  const stories = useMemo(() => {
    const map = new Map<string, PersonStory>();
    for (const m of feedSource) {
      const person = m.person;
      if (!person) continue;
      const story = map.get(person.name) ?? { id: person.id, name: person.name, photo: personImageSrc(person), count: 0, coverId: m.id, coverPath: null, hasNew: false };
      story.count++;
      if (!story.coverPath && m.thumbnailPath) {
        story.coverId = m.id;
        story.coverPath = m.thumbnailPath;
      }
      if (isAddedSince(m, newSince)) story.hasNew = true;
      map.set(person.name, story);
    }
    return [...map.values()].sort((a, b) => Number(b.hasNew) - Number(a.hasNew));
  }, [feedSource, newSince]);
  const selectedStory = stories.find(s => s.name === personFilter);
  const personFacets = useMemo(() => new Map(facets?.persons.map(person => [person.name, person])), [facets]);
  const personChipAvatar = (name: string) => (
    <PersonThumbnail person={personFacets.get(name) ?? { name }} className="avatar avatar-xs" />
  );
  const browseTags = useMemo(() => {
    const people = new Set(allPersons);
    return [...tagCounts].filter(([name]) => !people.has(name)).sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [tagCounts, allPersons]);

  // 서버가 고른 추천·가로 줄의 id를 카드 데이터로 바꾼다 (즐겨찾기 등이 새로고침되면 함께 갱신)
  const { featured, rows } = useMemo(() => {
    const byId = new Map(feedSource.map(m => [m.id, m]));
    const pick = (ids: string[]) => ids.flatMap(id => byId.get(id) ?? []);
    return {
      featured: feed.featuredId ? byId.get(feed.featuredId) : undefined,
      rows: feed.rows.map(row => ({ ...row, items: pick(row.ids) })),
    };
  }, [feedSource, feed]);

  const filter: LibraryFilter = useMemo(
    () => ({ q: search, person: personFilter, tag: tagFilter, sort: sortBy, fav: favOnly, watched: watchedFilter, res: resFilter, source: sourceFilter, ...(daysFilter ? { days: daysFilter } : {}), ...(visitVideos && { visitVideos }) }),
    [search, personFilter, tagFilter, sortBy, favOnly, watchedFilter, resFilter, sourceFilter, daysFilter, visitVideos]
  );
  const sortedMedia = useMemo(() => serverPaging ? initialMedia : filterAndSortMedia(initialMedia, filter), [initialMedia, filter, serverPaging]);
  const mindmapMode = viewMode === "mindmap";
  const selectedPersonId = useMemo(
    () => (personFilter ? facets?.persons.find(p => p.name === personFilter)?.id ?? selectedStory?.id ?? null : null),
    [facets?.persons, personFilter, selectedStory?.id],
  );
  const feedMindmapItems = useMemo(
    () => feedSource.map(item => toMindmapItem(item, newSince)),
    [feedSource, newSince],
  );
  const fallbackMindmapItems = useMemo(
    () => sortedMedia.map(item => toMindmapItem(item, newSince)),
    [sortedMedia, newSince],
  );
  // 검색어가 구간·챕터 이름과 맞으면 결과에 그 장면을 함께 보여 준다
  const matchedMarker = (media: { markers?: SceneMarker[] }) => findMatchedMarker(media.markers, filter.q);

  const totalPages = Math.max(1, Math.ceil((serverPaging?.total ?? sortedMedia.length) / pageSize));
  const currentPage = Math.min(page, totalPages);

  // 재생 화면으로 넘기는 목록 조건 (이전/다음 영상, "목록으로" 복귀에 사용)
  const filterQuery = toLibraryQuery(filter);
  const listQuery = toLibraryQuery(filter, {
    ...(mode === "library" ? { from: "library" } : {}),
    ...libraryPagingQuery(currentPage, pageSize),
  });

  const isServerPaged = Boolean(serverPaging);
  // 현재 조건을 주소에 반영해 뒤로 가기·새로고침 시에도 유지 (히스토리는 쌓지 않음)
  useEffect(() => {
    const query = toLibraryQuery(filter, libraryPagingQuery(currentPage, pageSize));
    const stage = new URLSearchParams(window.location.search).get("stage");
    if (mode === "discover" && stage && stage === feed.featuredId && !query) return;
    const url = window.location.pathname + query;
    if (url !== `${window.location.pathname}${window.location.search}`) {
      if (isServerPaged) { const timer = setTimeout(() => { setRequestedQueries(previous => [...previous.filter(value => value !== query), query]); startTransition(() => router.replace(url, { scroll: false })); }, 250); return () => clearTimeout(timer); }
      window.history.replaceState(null, "", url);
    }
  }, [filter, currentPage, pageSize, isServerPaged, router, mode, feed.featuredId]);
  const paged = serverPaging
    ? (binder ? sortedMedia.slice(0, BINDER_PAGE_SIZE) : sortedMedia)
    : sortedMedia.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const [coverSamples, setCoverSamples] = useState(() => new Map<string, Uint8ClampedArray | null>());
  const coverSamplesRef = useRef(new Map<string, Uint8ClampedArray | null>());
  const coverPendingRef = useRef(new Map<string, Uint8ClampedArray | null>());
  const coverCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const coverFlushRafRef = useRef(0);
  useEffect(() => () => {
    if (coverFlushRafRef.current) cancelAnimationFrame(coverFlushRafRef.current);
  }, []);
  const recordCover = useCallback((src: string, image: HTMLImageElement) => {
    if (!src.startsWith("/api/stream?") || coverSamplesRef.current.has(src) || coverPendingRef.current.has(src)) return;
    let pixels: Uint8ClampedArray | null = null;
    try {
      let canvas = coverCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.width = canvas.height = 8;
        coverCanvasRef.current = canvas;
      }
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context) {
        context.clearRect(0, 0, 8, 8);
        context.drawImage(image, 0, 0, 8, 8);
        pixels = new Uint8ClampedArray(context.getImageData(0, 0, 8, 8).data);
      }
    } catch { /* 외부 이미지의 픽셀에 접근할 수 없는 경우 저장된 주소만 비교한다. */ }
    coverPendingRef.current.set(src, pixels);
    if (!coverFlushRafRef.current) {
      coverFlushRafRef.current = requestAnimationFrame(() => {
        coverFlushRafRef.current = 0;
        const batch = coverPendingRef.current;
        if (!batch.size) return;
        coverPendingRef.current = new Map();
        setCoverSamples(previous => {
          const next = new Map(previous);
          for (const [k, v] of batch) {
            if (!next.has(k)) next.set(k, v);
            if (!coverSamplesRef.current.has(k)) coverSamplesRef.current.set(k, v);
          }
          while (next.size > 240) {
            const oldest = next.keys().next().value;
            if (oldest === undefined) break;
            next.delete(oldest);
            coverSamplesRef.current.delete(oldest);
          }
          return next;
        });
      });
    }
  }, []);
  const sharesArtist = (left?: MediaItem, right?: MediaItem) => Boolean(
    left?.person?.id && left.person.id === right?.person?.id && left.thumbnailPath && right.thumbnailPath,
  );
  const sharesCover = (left: MediaItem, right: MediaItem) => {
    if (!sharesArtist(left, right)) return false;
    if (left.thumbnailPath === right.thumbnailPath) return true;
    const leftSrc = getThumbnailSrc(left.id, left.thumbnailPath);
    const rightSrc = getThumbnailSrc(right.id, right.thumbnailPath);
    return Boolean(leftSrc && rightSrc && sameCoverPixels(coverSamples.get(leftSrc), coverSamples.get(rightSrc)));
  };

  const pageItems = Array.from({ length: totalPages }, (_, i) => i + 1)
    .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
    .reduce<(number | "…")[]>((acc, p, i, arr) => {
      if (i > 0 && p - (arr[i - 1] as number) > 1) acc.push("…");
      acc.push(p);
      return acc;
    }, []);

  const handleSearch = (v: string) => { setSearch(v); setPage(1); };
  const handleSort = (v: SortValue) => { setSortBy(v); setPage(1); };
  const handlePerson = (v: string) => { setPersonFilter(v); setPage(1); };
  const handleTag = (v: string) => { setTagFilter(v); setPage(1); };
  const handleFavOnly = (v: boolean) => { setFavOnly(v); setPage(1); };
  const handleWatched = (v: string) => { setWatchedFilter(v as WatchState | ""); setPage(1); };
  const handleRes = (v: string) => { setResFilter(v as ResolutionFilter | ""); setPage(1); };
  const handleSource = (v: string) => { setSourceFilter(v as SourceFilter | ""); setPage(1); };
  const clearFilters = () => { handlePerson(""); handleTag(""); handleFavOnly(false); handleWatched(""); handleRes(""); handleSource(""); setDaysFilter(0); setVisitVideos(undefined); };
  const resetFilters = () => { handleSearch(""); clearFilters(); handleSort(DEFAULT_SORT); };

  // 저장한 조건 적용: 주소 형식으로 저장했으므로 같은 규칙으로 읽는다
  const applySavedFilter = (query: string) => {
    const saved = parseLibraryFilter(Object.fromEntries(new URLSearchParams(query)));
    setSearch(saved.q);
    setPersonFilter(saved.person);
    setTagFilter(saved.tag);
    setSortBy(saved.sort);
    setFavOnly(saved.fav);
    setWatchedFilter(saved.watched);
    setResFilter(saved.res);
    setSourceFilter(saved.source);
    setDaysFilter(saved.days || 0);
    setVisitVideos(saved.visitVideos);
    setPage(1);
  };
  const submitSavedFilter = (e: React.FormEvent) => {
    e.preventDefault();
    const name = savingName?.trim();
    if (!name) return;
    savedFilters.save(name, filterQuery);
    setSavingName(null);
  };

  // 여러 개 선택: 삭제 등으로 목록에서 사라진 영상은 선택에서도 뺀다
  const visibleSelectedIds = [...selectedIds].filter(id => initialMedia.some(m => m.id === id));
  const toggleSelect = useCallback((id: string) => setSelectedIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()); };

  // 2번: 페이지 이동 시 목록 상단으로 스크롤
  const goToPage = (p: number) => {
    setPage(p);
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const isFiltered = Boolean(search || personFilter || tagFilter || favOnly || watchedFilter || resFilter || sourceFilter || daysFilter || visitVideos);
  const libraryTotal = serverPaging?.libraryTotal ?? initialMedia.length;
  const canSaveFilter = isFiltered || sortBy !== DEFAULT_SORT || (mode === "library" && showFilters);
  const isEmptyLibrary = (serverPaging?.libraryTotal ?? initialMedia.length) === 0;
  // 시청 상태는 로그인 사용자만 기록되므로 그때만, 해상도는 해상도를 아는 영상이 있을 때만 필터에 보인다
  const hasResolutions = initialMedia.some(m => m.height);
  const hasFilterOptions = !isEmptyLibrary || allPersons.length > 0 || allTags.length > 0 || Boolean(session) || hasResolutions;
  const visitArtistName = facets?.persons.find(person => person.id === visitVideos?.artistId)?.name;
  const activeFilterCount = [personFilter, tagFilter, favOnly, watchedFilter, resFilter, sourceFilter, daysFilter, visitVideos].filter(Boolean).length;
  const watchedLabel = WATCH_STATES.find(s => s.value === watchedFilter)?.label;
  const resLabel = RESOLUTION_FILTERS.find(r => r.value === resFilter)?.label;
  const sourceLabel = SOURCE_FILTERS.find(s => s.value === sourceFilter)?.label;
  // 정렬을 바꾼 것도 "전체 목록을 보겠다"는 뜻이라 피드를 접고 결과를 위로 올린다
  const showFeed = mode === "discover" && !isEmptyLibrary && !isFiltered && sortBy === DEFAULT_SORT && currentPage === 1 && !selectMode;
  const showSavedFilters = !showFeed || showFilters;
  const savedFilters = useSavedFilters(showSavedFilters);
  const sectionIsVisible = (id: HomeSection) => (id === "hero" && Boolean(initialComparison)) || !activeHomePreferences.hidden.includes(id);
  const { observe: lookbookRef, ready: lookbookImageReady } = useNearViewport<HTMLSpanElement>(
    showFeed && sectionIsVisible("curation") && Boolean(lookbookTeaser),
  );
  const mediaToCheck = showFeed
    ? rows.filter(row => sectionIsVisible(row.kind)).flatMap(row => row.items.slice(0, activeHomePreferences.count))
    : viewMode === "table" || mindmapMode ? [] : paged;
  const availability = useMediaAvailability(mediaToCheck.filter(item => !item.isExternal).map(item => item.id), session ? `${session.id}:${Boolean(session.secretMode)}` : undefined);
  const withAvailability = (media: MediaItem) => availability[media.id] ? { ...media, ...availability[media.id] } : media;

  // 인덱스 탭은 즐겨찾기·시청 상태·최근 추가 조건을 하나씩 고른다 (인물·태그·검색어는 그대로 둔다)
  type IndexTab = "all" | "fav" | "unwatched" | "new";
  const indexTabs: { value: IndexTab; label: string; title?: string }[] = [
    { value: "all", label: "전체" },
    ...(session ? [{ value: "fav" as const, label: "즐겨찾기" }, { value: "unwatched" as const, label: "안 본 영상" }] : []),
    { value: "new", label: "새로 추가", title: `최근 ${NEW_TAB_DAYS}일에 추가한 영상` },
  ];
  const activeIndexTab: IndexTab | null =
    visitVideos ? null : !favOnly && !watchedFilter && !daysFilter ? "all"
    : favOnly && !watchedFilter && !daysFilter ? "fav"
    : !favOnly && watchedFilter === "unwatched" && !daysFilter ? "unwatched"
    : !favOnly && !watchedFilter && daysFilter === NEW_TAB_DAYS ? "new"
    : null;
  const selectIndexTab = (tab: IndexTab) => {
    setFavOnly(tab === "fav");
    setWatchedFilter(tab === "unwatched" ? "unwatched" : "");
    setVisitVideos(undefined);
    setDaysFilter(tab === "new" ? NEW_TAB_DAYS : 0);
    setPage(1);
  };

  const indexTabBar = !isEmptyLibrary && (
    <div className="index-tabs" id="library-index-tabs" role="group" aria-label="목록 고르기">
      {indexTabs.map(tab => (
        <button key={tab.value} type="button" className="index-tab" aria-pressed={activeIndexTab === tab.value} onClick={() => selectIndexTab(tab.value)} title={tab.title}>
          {tab.label}
        </button>
      ))}
    </div>
  );

  const renderCards = () => paged.map((media, index) => {
    const albumGrid = mode === "library" && viewMode === "grid";
    const previous = paged[index - 1];
    const next = paged[index + 1];
    const joinsPrevious = albumGrid && previous && sharesCover(media, previous);
    const joinsNext = albumGrid && next && sharesCover(media, next);
    const albumEdge = joinsPrevious ? (joinsNext ? "middle" : "end") : joinsNext ? "start" : undefined;
    return <MediaCard
      key={media.id}
      media={withAvailability(media)}
      eager={index < EAGER_CARD_COUNT}
      priority={index === 0}
      isNew={isAddedSince(media, newSince)}
      listQuery={listQuery}
      selectMode={selectMode}
      selected={selectedIds.has(media.id)}
      onToggleSelect={toggleSelect}
      matchedMarker={matchedMarker(media)}
      albumEdge={albumEdge}
      onCoverLoad={albumGrid ? recordCover : undefined}
      phoneShortTitle={binder}
    />;
  });

  const homeSections: Partial<Record<HomeSection, React.ReactNode>> = showFeed ? {
    hero: featured && (
      <div className="mz-hero-stage" id="today-pick">
        <HomeHero
          key={`${featured.id}:${openComparison}:${initialComparison?.stageId ?? ""}:${initialComparison?.start ?? ""}`}
          initialComparison={initialComparison}
          initiallyOpen={openComparison}
          media={featured}
          reason={feed.featuredReason}
          period={featuredPeriod}
          stages={stageOptions.flatMap(option => {
            const media = feedSource.find(item => item.id === option.id);
            return media ? [{ media, scenes: option.scenes }] : [];
          })}
        />
        {encoreTicket}
      </div>
    ),
    continue: session && watchShelf && <WatchShelf key={`${session.id}:${Boolean(session.secretMode)}`} {...watchShelf} />,
    memories: homeMemories.length > 0 && <HomeMemories items={homeMemories.slice(0, activeHomePreferences.count)} />,
    curation: (
      <section className="mz-curation-section" id="archive-curation" aria-labelledby="archive-curation-title">
        <div className="collection-section-head">
          <div className="section-head-stack">
            <span className="section-kicker">PLAY TIME</span>
            <h2 className="section-title" id="archive-curation-title">
              <Icon name="sparkles" size={18} />
              오늘의 놀이
            </h2>
          </div>
        </div>
        <div className="mz-curation-grid">
          {gachaPool.length > 0 && <BlindPackGacha items={gachaPool} />}
          <Link href="/versus" prefetch={false} className="mz-feature-tile">
            <span className="mz-feature-thumb is-versus" aria-hidden="true">
              <Icon name="zap" size={22} />
              <span className="mz-versus-pill">VS</span>
            </span>
            <span className="mz-feature-body">
              <span className="mz-kicker">STAGE VERSUS</span>
              <strong>무대 밸런스 게임</strong>
              <p>두 무대를 15초씩 보고 고르기</p>
            </span>
            <Icon name="chevronRight" size={18} className="mz-feature-arrow" />
          </Link>
          <Link href="/lookbook" prefetch={false} className="mz-feature-tile">
            <span ref={lookbookRef} className="mz-feature-thumb" aria-hidden="true">
              {lookbookTeaser && lookbookImageReady ? (
                <ResponsiveThumbnail src={`/api/media/${lookbookTeaser.mediaId}/outfits/${lookbookTeaser.id}`} alt="" sizes="128px" />
              ) : (
                <Icon name="image" size={24} />
              )}
            </span>
            <span className="mz-feature-body">
              <span className="mz-kicker">STAGE LOOKBOOK</span>
              <strong>무대 착장 룩북</strong>
              <p>{lookbookTeaser ? `${lookbookTeaser.personName ? `${lookbookTeaser.personName} · ` : ""}무대 착장 ${lookbookTeaser.outfitCount}컷` : "영상 속 의상과 브랜드 찾기"}</p>
            </span>
            <Icon name="chevronRight" size={18} className="mz-feature-arrow" />
          </Link>
        </div>
      </section>
    ),
    topics: browseTags.length > 0 && (
      <section className="discovery-topics" aria-labelledby="browse-topics-title">
        <div>
          <h2 id="browse-topics-title">어떤 영상이 끌리나요?</h2>
          <p>관심 있는 주제로 바로 찾아보세요.</p>
        </div>
        <div className="discovery-topic-links">
          {browseTags.map(([name, count]) => (
            <button key={name} type="button" onClick={() => handleTag(name)}>
              <span>#{name}</span><span className="discovery-topic-count">{count}</span><Icon name="chevronRight" size={15} />
            </button>
          ))}
        </div>
      </section>
    ),
    stages: stageSpread,
    following: session && !openComparison && <FollowedStages key={session.id} userId={session.id} />,
    mood: <ColorMoodExplorer items={feedSource} />,
    people: stories.length > 0 && (
      <div id="browse-people">
        <PersonStories
          deferPhotos
          stories={stories}
          selected={personFilter}
          onSelect={handlePerson}
          media={feedMindmapItems}
          listQuery={listQuery}
          onOpenArtistPicker={session ? () => setArtistPickerOpen(true) : undefined}
        />
      </div>
    ),
    ...Object.fromEntries(rows.filter(row => row.items.length > 0).map(row => [
      row.kind,
      <MediaRow key={row.kind} compact={!browseArchive} kind={row.kind} title={row.title} items={row.items.slice(0, activeHomePreferences.count).map(withAvailability)} isNew={m => isAddedSince(m, newSince)} />,
    ])),
  } : {};

  const visibleSections = activeHomePreferences.order.filter(id => sectionIsVisible(id) && homeSections[id]);
  const homeSectionElements = visibleSections.map(id => (
    <div key={id} className={homeStyles.section} data-home-section={id} data-rail-size={activeHomePreferences.size}>
      {homeSections[id]}
    </div>
  ));
  if (showFeed && !browseArchive && !openComparison && session !== undefined) {
    const latestIndex = visibleSections.indexOf("latest");
    homeSectionElements.splice(latestIndex === -1 ? 1 : latestIndex, 0,
      <VisitSummary key="visit-summary" owner={session?.id ?? GUEST_VISIT_OWNER} secretMode={Boolean(session?.secretMode)} />,
    );
  }
  const shortcuts: Partial<Record<HomeSection, [href: string, label: string, short: string]>> = {
    continue: ["#continue-watching", "나의 시청", "나의 시청"],
    latest: ["#new-videos", "새 영상", "새 영상"],
    people: ["#browse-people", "인물별 보기", "인물"],
    curation: ["#archive-curation", "오늘의 놀이", "놀이"],
    memories: ["#archive-memories", "그날의 아카이브", "기록"],
  };

  return (
    <div className={`library-page${mode === "discover" ? " discovery-home" : ""}`} data-home-feed={showFeed || undefined}>
      {mode === "discover" ? <h1 className="sr-only">{browseArchive ? "보관함 탐색" : "영상 둘러보기"}</h1> : <div className="page-header library-page-header">
        <h1 className="page-title">전체 영상 <span className="library-title-count" aria-label={`총 ${libraryTotal.toLocaleString()}개`}>{libraryTotal.toLocaleString()}</span></h1>
        <button type="button" className="library-collection-info" aria-expanded={showCollection}
          aria-controls="library-collection-summary" onClick={() => setShowCollection(value => !value)}>
          컬렉션 현황 <Icon name={showCollection ? "chevronUp" : "chevronDown"} size={14} />
        </button>
        <dl id="library-collection-summary" className="library-summary" hidden={!showCollection} aria-label="라이브러리 현황">
          <div><dt>영상</dt><dd>{(serverPaging?.libraryTotal ?? initialMedia.length).toLocaleString()}<span>개</span></dd></div>
          <div><dt>인물</dt><dd>{allPersons.length.toLocaleString()}<span>명</span></dd></div>
          <div><dt>태그</dt><dd>{allTags.length.toLocaleString()}<span>개</span></dd></div>
        </dl>
      </div>}

      {/* 검색 + 정렬 — 홈 맨 위에 두고, 검색·필터·정렬을 바꾸면 아래 피드 대신 결과 목록이 바로 올라온다 */}
      <div className={`library-toolbar${showFeed ? " is-home-compact" : ""}`} role="search">
        <div className="input-group has-action library-search">
          <Icon name="search" size={18} className="input-icon" />
          <input
            type="search"
            className="input-field"
            placeholder={showFeed || isPhone ? "영상·인물 검색" : "제목, 인물, 태그, 메모 검색"}
            aria-label="미디어 검색"
            title="검색 예시 · ㅇㅇㄹ · 아일릿 4K · 지난주 · 안본 잇지"
            aria-describedby={search.trim() ? "library-search-hint" : undefined}
            value={search}
            onChange={e => handleSearch(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape") handleSearch(""); }}
          />
          {search && <span className="input-action">
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => handleSearch("")} aria-label="검색어 지우기" title="검색어 지우기">
                <Icon name="x" size={16} />
              </button>
          </span>}
        </div>
        {(hasFilterOptions || showFeed) && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-expanded={showFilters}
            aria-controls={hasFilterOptions && showFilters ? "library-filters" : mode === "discover" && showFeed && showFilters ? "library-index-tabs" : undefined}
            onClick={() => {
              if (showFeed) setShowAlbums(false);
              setShowFilters(v => !v);
            }}
          >
            <Icon name="slidersHorizontal" size={16} />
            필터
            {activeFilterCount > 0 && <span className="nav-badge" aria-label={`${activeFilterCount}개 적용됨`}>{activeFilterCount}</span>}
          </button>
        )}
        {!showFeed && <SubtitleSearch compact />}
        {!!facets?.persons.length && (
          <button
            ref={albumButtonRef}
            aria-label="가수별 앨범"
            title="가수별 앨범"
            type="button"
            className="btn btn-secondary"
            aria-expanded={showAlbums}
            aria-controls={showAlbums ? "artist-album-panel" : undefined}
            onClick={() => {
              if (showFeed) setShowFilters(false);
              setShowAlbums(v => !v);
            }}
          >
            <Icon name="disc" size={16} />
            <span className="album-tool-label">가수별 앨범</span>
            <span className="home-tool-short" aria-hidden="true">앨범</span>
          </button>
        )}
        {showFeed && <SubtitleSearch compact onOpen={() => {
          setShowFilters(false);
          setShowAlbums(false);
        }} />}
      </div>

      {showAlbums && !!facets?.persons.length && (
        <section id="artist-album-panel" className="card artist-album-panel" aria-label="가수별 앨범">
          <div className="artist-album-panel-head">
            <span className="artist-album-panel-title"><Icon name="disc" size={16} />가수별 앨범 바로가기</span>
            <button type="button" className="icon-btn icon-btn-sm" aria-label="가수별 앨범 닫기" title="가수별 앨범 닫기" onClick={closeAlbums}>
              <Icon name="x" size={16} />
            </button>
          </div>
          <input
            type="search"
            className="input-field"
            aria-label="앨범을 볼 가수 검색"
            placeholder="가수 이름 검색"
            value={artistSearch}
            onChange={e => setArtistSearch(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape") closeAlbums(); }}
          />
          <nav aria-label="가수별 앨범 바로가기">
            {albumArtists.map(p => (
              <Link key={p.id} prefetch={false} className="btn btn-secondary btn-sm" href={`/persons/${encodeURIComponent(p.id)}?albums=1#artist-albums`}>{p.name}</Link>
            ))}
            {!albumArtists.length && <span role="status" className="field-hint">일치하는 가수가 없습니다.</span>}
          </nav>
        </section>
      )}

      {!showFeed && (mode === "discover" || isFiltered) && <div className="library-search-summary" aria-busy={navigating}>
        <div className="library-search-summary-head">
            <p className="result-count" aria-live="polite">
              <span className="status-dot" aria-hidden="true" />
              {isFiltered ? (
                <span>검색 결과 <strong>{(serverPaging?.total ?? sortedMedia.length).toLocaleString()}</strong>개 / 전체 {(serverPaging?.libraryTotal ?? initialMedia.length).toLocaleString()}개</span>
              ) : (
                <span>보관된 미디어 <strong>{(serverPaging?.libraryTotal ?? initialMedia.length).toLocaleString()}</strong>개</span>
              )}
            </p>
          {isFiltered && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { handleSearch(""); clearFilters(); }}>
            <Icon name="refresh" size={14} />검색·필터 초기화
          </button>}
        </div>
          {activeFilterCount > 0 && (
            <div className="active-filters">
              {favOnly && (
                <button type="button" className="chip chip-removable" onClick={() => handleFavOnly(false)} aria-label="즐겨찾기 필터 해제">
                  즐겨찾기
                  <Icon name="x" size={13} />
                </button>
              )}
              {watchedLabel && (
                <button type="button" className="chip chip-removable" onClick={() => handleWatched("")} aria-label={`시청 상태 필터 ${watchedLabel} 해제`}>
                  {watchedLabel} 영상
                  <Icon name="x" size={13} />
                </button>
              )}
              {resLabel && (
                <button type="button" className="chip chip-removable" onClick={() => handleRes("")} aria-label={`해상도 필터 ${resLabel} 해제`}>
                  {resLabel}
                  <Icon name="x" size={13} />
                </button>
              )}
              {sourceLabel && (
                <button type="button" className="chip chip-removable" onClick={() => handleSource("")} aria-label={`저장 방식 필터 ${sourceLabel} 해제`}>
                  {sourceLabel}
                  <Icon name="x" size={13} />
                </button>
              )}
              {personFilter && (
                <button type="button" className="chip chip-removable" onClick={() => handlePerson("")} aria-label={`인물 필터 ${personFilter} 해제`}>
                  {personChipAvatar(personFilter)}
                  {personFilter}
                  <Icon name="x" size={13} />
                </button>
              )}
              {selectedStory && (
                <Link href={`/persons/${selectedStory.id}`} className="btn btn-ghost btn-sm">
                  <Icon name="user" size={14} />
                  인물 페이지
                </Link>
              )}
              {tagFilter && (
                <button type="button" className="chip chip-removable" onClick={() => handleTag("")} aria-label={`태그 필터 ${tagFilter} 해제`}>
                  #{tagFilter}
                  <Icon name="x" size={13} />
                </button>
              )}
              {visitVideos && <button type="button" className="chip chip-removable" onClick={() => { setVisitVideos(undefined); setPage(1); }} aria-label="지난 방문 필터 해제">
                지난 방문 이후 새 영상{visitArtistName && " · " + visitArtistName} <Icon name="x" size={13} />
              </button>}
              {daysFilter > 0 && <button type="button" className="chip chip-removable" onClick={() => { setDaysFilter(0); setPage(1); }} aria-label="기간 필터 해제">
                최근 {daysFilter}일 <Icon name="x" size={13} />
              </button>}
            </div>
          )}
      </div>}

      {/* 바인더 인덱스 탭: 자주 쓰는 목록을 한 번에 (즐겨찾기·안 본 영상은 로그인 사용자만) */}
      {mode === "discover" && (!showFeed || showFilters) && indexTabBar}

      {search.trim() && (
        <p className="search-hint" id="library-search-hint">
          띄어 쓴 단어는 모두 포함 · <kbd className="kbd">a|b</kbd> 둘 중 하나 · <kbd className="kbd">-단어</kbd> 빼기 · <kbd className="kbd">&quot;구절&quot;</kbd> 그대로 찾기
        </p>
      )}

      {/* 로그인 시 검색 조건을 계정에 저장해 기기 간 동기화한다. */}
      {showSavedFilters && (savedFilters.list.length > 0 || canSaveFilter || savingName !== null || Boolean(session && savedFilters.hasLocal)) && (
        <div className="saved-filters" role="group" aria-label="저장한 조건">
          <strong className={homeStyles.savedLabel}>저장한 조건</strong>
          {savedFilters.list.slice(0, 6).map(saved => (
            <span key={saved.name} className="saved-filter">
              <button type="button" className="chip" aria-pressed={toLibraryQuery(parseLibraryFilter(Object.fromEntries(new URLSearchParams(saved.query)))) === filterQuery} onClick={() => applySavedFilter(saved.query)}>
                {saved.name}
              </button>
            </span>
          ))}
          {(canSaveFilter || savingName !== null) && (savingName === null ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSavingName(search.trim() || personFilter || tagFilter)}>
              <Icon name="plus" size={14} />
              현재 조건 저장
            </button>
          ) : (
            <form className="saved-filter-form" onSubmit={submitSavedFilter}>
              <input
                className="input-field"
                value={savingName}
                onChange={e => setSavingName(e.target.value)}
                onKeyDown={e => { if (e.key === "Escape") setSavingName(null); }}
                maxLength={session ? 60 : 30}
                placeholder="조건 이름"
                aria-label="저장할 조건 이름"
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={!savingName.trim()}>
                {savedFilters.list.some(saved => saved.name === savingName.trim()) ? "덮어쓰기" : "저장"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSavingName(null)}>취소</button>
            </form>
          ))}
          {savedFilters.list.length > 0 && (
            <details className={homeStyles.savedDetails}>
              <summary>저장한 조건 관리 ({savedFilters.list.length})</summary>
              <ul className={homeStyles.savedList}>
                {savedFilters.list.map(saved => (
                  <li key={saved.name}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => applySavedFilter(saved.query)}>
                      <Icon name="listVideo" size={14} />{saved.name}
                    </button>
                    {removingName === saved.name ? <>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { savedFilters.remove(saved.name); setRemovingName(null); }}>삭제</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemovingName(null)}>취소</button>
                    </> : (
                      <button type="button" className="icon-btn icon-btn-sm" aria-label={`${saved.name} 삭제`} title="저장한 조건 삭제" onClick={() => setRemovingName(saved.name)}>
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {session && savedFilters.hasLocal && <button type="button" className="btn btn-ghost btn-sm" onClick={savedFilters.importLocal}>이 기기의 조건 가져오기</button>}
        </div>
      )}

      {/* 7번: 인물·태그 필터 (필터 버튼으로 펼침) */}
      {hasFilterOptions && showFilters && (
        <div className="card filter-panel" id="library-filters">
          <div className="filter-row">
            <span className="filter-label"><Icon name="sparkles" size={14} />빠른 필터</span>
            <div className="filter-chips" role="group" aria-label="빠른 필터">
              {session && <>
                <button className="chip" type="button" aria-pressed={watchedFilter === "unwatched"} onClick={() => handleWatched(watchedFilter === "unwatched" ? "" : "unwatched")}>안 본 영상</button>
                <button className="chip" type="button" aria-pressed={favOnly} onClick={() => handleFavOnly(!favOnly)}>즐겨찾기</button>
              </>}
              <button className="chip" type="button" aria-pressed={daysFilter === NEW_TAB_DAYS} onClick={() => {
                setDaysFilter(daysFilter === NEW_TAB_DAYS ? 0 : NEW_TAB_DAYS);
                setPage(1);
              }}>최근 30일</button>
              <button className="chip" type="button" aria-pressed={resFilter === "uhd"} onClick={() => handleRes(resFilter === "uhd" ? "" : "uhd")}>4K 고화질</button>
              <button className="chip" type="button" aria-pressed={sourceFilter === "link"} onClick={() => handleSource(sourceFilter === "link" ? "" : "link")}>링크 전용</button>
            </div>
          </div>
          <FilterRow
            label="저장 방식"
            icon="link"
            items={SOURCE_FILTERS.map(s => s.value)}
            selected={sourceFilter}
            onSelect={handleSource}
            format={v => SOURCE_FILTERS.find(s => s.value === v)?.label ?? v}
          />
          {allPersons.length > 0 && (
            <FilterRow
              label="인물"
              icon="user"
              items={allPersons}
              selected={personFilter}
              onSelect={handlePerson}
              expanded={showAllPersons}
              onToggleExpanded={() => setShowAllPersons(!showAllPersons)}
              counts={personCounts}
              renderAvatar={personChipAvatar}
            />
          )}
          {allTags.length > 0 && (
            <FilterRow
              label="태그"
              icon="tag"
              items={allTags}
              selected={tagFilter}
              onSelect={handleTag}
              expanded={showAllTags}
              onToggleExpanded={() => setShowAllTags(!showAllTags)}
              format={t => `#${t}`}
              counts={tagCounts}
            />
          )}
          {session && (
            <FilterRow
              label="시청 상태"
              icon="eye"
              items={WATCH_STATES.map(s => s.value)}
              selected={watchedFilter}
              onSelect={handleWatched}
              format={v => WATCH_STATES.find(s => s.value === v)?.label ?? v}
            />
          )}
          {hasResolutions && (
            <FilterRow
              label="해상도"
              icon="hardDrive"
              items={RESOLUTION_FILTERS.map(r => r.value)}
              selected={resFilter}
              onSelect={handleRes}
              format={v => RESOLUTION_FILTERS.find(r => r.value === v)?.label ?? v}
            />
          )}
        </div>
      )}

      {showFeed && (
        <>
          {!browseArchive && (
            <div className="home-shortcuts">
              <nav className="discovery-jump-links" aria-label="홈 바로가기">
                {visibleSections.map(id => {
                  const shortcut = shortcuts[id];
                  if (!shortcut) return null;
                  const [href, label, short] = shortcut;
                  return <a key={id} href={href} aria-label={label}>
                    <span className="home-jump-full">{label}</span>
                    <span className="home-jump-short">{short}</span>
                  </a>;
                })}
                <Link className={visibleSections.includes("latest") ? "home-jump-full" : undefined} href="/library">
                  전체 {libraryTotal.toLocaleString()}개
                </Link>
              </nav>
              <Link className="home-library-total" href="/discover/archive" prefetch={false} aria-label="보관함 탐색" title="색감, 주제, 무대별로 보관함 탐색">
                <span className="home-browse-label">보관함 탐색</span><span className="home-browse-short">탐색</span><Icon name="chevronRight" size={14} />
              </Link>
              {session && <HomePreferencesControl preferences={activeHomePreferences} artists={facets?.persons ?? []} onSave={saved => {
                setSavedHomePreferences({ base: homePreferences, value: saved });
                router.refresh();
              }} />}
            </div>
          )}
          {!browseArchive && !openComparison && session && (
            <QuestJournal key={JSON.stringify(["quest", session.id, session.secretMode])} refreshOn={feedSource} />
          )}
          {showFeed && !browseArchive && !openComparison && session && artistOnboarding?.autoShow && !inlineOnboardingDismissed && (facets?.persons.length ?? 0) > 0 && (
            <ArtistOnboardingCard
              mode="inline"
              artists={facets?.persons ?? []}
              initialFollowedIds={artistOnboarding.followedIds}
              onComplete={() => {
                setInlineOnboardingDismissed(true);
                router.refresh();
              }}
              onSkip={() => setInlineOnboardingDismissed(true)}
            />
          )}
          {homeSectionElements}
          {browseArchive && <div className="discovery-library-link">
            <div><h2>영상 더 찾아보기</h2><p>{libraryTotal.toLocaleString()}개의 영상을 인물과 태그로 둘러볼 수 있어요.</p></div>
            <Link href="/library" className="btn btn-secondary">전체 영상 보기 <Icon name="chevronRight" size={16} /></Link>
          </div>}
          {browseArchive && session === null && (
            <aside className="discovery-save-note">
              <Icon name="heart" size={20} />
              <div><h2>좋아하는 순간을 다시 만나는 방법.</h2><p>로그인하면 즐겨찾기와 재생목록에 담고, 보던 영상도 이어볼 수 있어요.</p></div>
              <LoginLink className="btn btn-primary">로그인하고 저장하기</LoginLink>
            </aside>
          )}
        </>
      )}

      {!showFeed && <>
      {mode === "discover" && selectedStory && !selectMode && (
        <PersonStories stories={stories} selected={personFilter} onSelect={handlePerson} />
      )}
      {/* 10번: 총 개수 + 적용된 필터 */}
      <div className="result-bar" ref={resultsRef} id="library-results" aria-busy={navigating}>
        <span role="status" className="sr-only">{navigating ? "목록을 불러오는 중…" : ""}</span>
        {mode === "library" && indexTabBar}
        <div className="result-actions">
          <select className="input-field view-select result-sort" aria-label="정렬 기준" value={sortBy} onChange={e => handleSort(e.target.value as SortValue)}>
            {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {/* 보기 방식·격자 크기·한 페이지 개수 (이 브라우저에 기억). 휴대폰은 "보기" 버튼 하나로 모은다 */}
          {sortedMedia.length > 0 && <LibraryViewSheet groups={[
            { label: "보기 방식", options: viewModes.map(option => ({ key: option.value, label: option.label, active: viewMode === option.value, onSelect: () => changeViewMode(option.value) })) },
            { label: "카드 모양", options: DENSITY_PRESETS.map(preset => ({ key: preset.id, label: preset.label, active: activeDensity === preset.id, onSelect: () => changeDensity(preset.id) })) },
            ...(viewMode === "grid" ? [{ label: "크기", options: GRID_SIZES.map(size => ({ key: size.value, label: size.label, active: view.size === size.value, onSelect: () => updateView({ size: size.value }) })) }] : []),
            ...(!binder && !mindmapMode ? [{ label: "한 페이지", options: PAGE_SIZES.map(size => ({ key: size, label: `${size}개`, active: pageSize === size, onSelect: () => changePageSize(size) })) }] : []),
          ]} />}
          {session && sortedMedia.length > 0 && !selectMode && (
            <button type="button" className="btn btn-ghost btn-sm result-select" onClick={() => setSelectMode(true)}>
              <Icon name="checkSquare" size={15} />
              <span><span className="hide-mobile">여러 개 </span>선택</span>
            </button>
          )}
          {sortedMedia.length > 0 && (
            <div className="view-controls hide-mobile">
              <select className="input-field view-select" aria-label="보기 밀도 프리셋" value={activeDensity} onChange={event => changeDensity(event.target.value)}>
                <option value="" disabled>사용자 지정 보기</option>
                {DENSITY_PRESETS.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
              <div className="view-switch" role="group" aria-label="보기 방식">
                {viewModes.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    className="icon-btn icon-btn-sm"
                    aria-pressed={viewMode === option.value}
                    onClick={() => changeViewMode(option.value)}
                    aria-label={`${option.label} 보기`}
                    title={`${option.label} 보기`}
                  >
                    <Icon name={option.icon} size={16} />
                  </button>
                ))}
              </div>
              {viewMode === "grid" && (
                <select className="input-field view-select" aria-label="격자 크기" value={view.size} onChange={e => updateView({ size: e.target.value as LibraryView["size"] })}>
                  {GRID_SIZES.map(size => <option key={size.value} value={size.value}>크기 {size.label}</option>)}
                </select>
              )}
              {!binder && !mindmapMode && <select
                className="input-field view-select"
                aria-label="한 페이지 개수"
                value={pageSize}
                onChange={e => changePageSize(Number(e.target.value) as LibraryView["pageSize"])}
              >
                {PAGE_SIZES.map(size => <option key={size} value={size}>{size}개씩</option>)}
              </select>}
            </div>
          )}
        </div>
      </div>

      {navigating && sortedMedia.length === 0 ? (
        <MediaCardSkeletons />
      ) : sortedMedia.length === 0 ? (
        <div className="empty-state library-empty-state" data-kind={isEmptyLibrary ? "library" : "search"}>
          <div className="empty-state-icon">
            <Icon name={isEmptyLibrary ? "film" : "search"} size={28} />
          </div>
          <h2 className="empty-state-title">
            {isEmptyLibrary ? "아직 저장된 영상이 없습니다" : "검색 결과가 없습니다"}
          </h2>
          <p className="empty-state-desc">
            {isEmptyLibrary
              ? "첫 영상을 추가하면 이곳에서 찾아보고 재생할 수 있습니다."
              : "검색어를 바꾸거나 적용된 필터를 지워 보세요."}
          </p>
          <div className="empty-state-actions">
            {!isEmptyLibrary ? (
              <>
                <button type="button" onClick={resetFilters} className="btn btn-primary">
                  <Icon name="refresh" size={16} />
                  검색 및 필터 초기화
                </button>
                <Link href="/" className="btn btn-secondary">추천 영상 둘러보기</Link>
              </>
            ) : session === null ? (
              <LoginLink className="btn btn-primary btn-lg">
                <Icon name="logIn" size={18} />
                로그인하고 시작하기
              </LoginLink>
            ) : (
              <>
                <Link href="/add" className="btn btn-primary btn-lg">
                  <Icon name="plus" size={18} strokeWidth={2.5} />
                  첫 영상 추가하기
                </Link>
                {session?.role === "ADMIN" && (
                  <Link href="/settings#media-reconnect" className="btn btn-secondary">
                    <Icon name="folder" size={16} />
                    폴더에서 가져오기
                  </Link>
                )}
                <Link href="/discover" className="btn btn-secondary">
                  <Icon name="search" size={16} />
                  영상 탐색하기
                </Link>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          {!selectMode && search.trim() && search.trim() === initialFilter.q.trim() && comparisons.length > 0 && (
            <nav className="home-hero-scene-chips" aria-label="다른 무대 비교">
              {comparisons.map(item => <Link key={item.id} className="chip" prefetch={false} href={`/?stage=${encodeURIComponent(item.id)}#today-pick`}>
                {item.label} · 다른 무대 비교
              </Link>)}
            </nav>
          )}
          {mindmapMode ? (
            <LibraryMindmapSection
              filterQuery={filterQuery}
              fallbackItems={fallbackMindmapItems}
              fallbackTotal={serverPaging?.total ?? sortedMedia.length}
              selectedPersonId={selectedPersonId}
              listQuery={listQuery}
              onFilterPerson={handlePerson}
              onFilterTag={handleTag}
            />
          ) : viewMode === "table" ? (
            <MediaTable
              items={paged}
              listQuery={listQuery}
              sortBy={sortBy}
              onSort={handleSort}
              isNew={m => isAddedSince(m, newSince)}
              selectMode={selectMode}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              matchedMarker={matchedMarker}
            />
          ) : binder ? (
            <BinderView page={currentPage} totalPages={totalPages} count={paged.length} onTurnPage={goToPage}>
              {renderCards()}
            </BinderView>
          ) : (
            <div className={`media-grid ${viewMode === "list" ? "is-list" : `is-${view.size}`}`}>
              {renderCards()}
            </div>
          )}

          {/* 2번: 페이지네이션 */}
          {!binder && !mindmapMode && totalPages > 1 && (
            <nav className="pagination" aria-label="페이지 이동">
              <button
                type="button"
                className="page-btn"
                onClick={() => goToPage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                aria-label="이전 페이지"
              >
                <Icon name="chevronLeft" size={16} />
                <span className="hide-mobile">이전</span>
              </button>

              {pageItems.map((p, i) =>
                p === "…" ? (
                  <span key={`ellipsis-${i}`} className="page-ellipsis" aria-hidden="true">…</span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    className="page-btn"
                    onClick={() => goToPage(p)}
                    aria-current={currentPage === p ? "page" : undefined}
                    aria-label={`${p}페이지`}
                  >
                    {p}
                  </button>
                )
              )}

              <button
                type="button"
                className="page-btn"
                onClick={() => goToPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                aria-label="다음 페이지"
              >
                <span className="hide-mobile">다음</span>
                <Icon name="chevronRight" size={16} />
              </button>
            </nav>
          )}
        </>
      )}

      </>}

      {selectMode && (
        <BulkActionBar
          selectedIds={visibleSelectedIds}
          onSelectAll={() => setSelectedIds(new Set(sortedMedia.map(m => m.id)))}
          onClearSelection={() => setSelectedIds(new Set())}
          onExit={exitSelectMode}
        />
      )}
      {artistPickerOpen && session && (
        <ArtistOnboardingCard
          mode="dialog"
          artists={facets?.persons}
          initialFollowedIds={artistOnboarding?.followedIds}
          onComplete={() => {
            setInlineOnboardingDismissed(true);
            router.refresh();
          }}
          onClose={() => setArtistPickerOpen(false)}
        />
      )}
    </div>
  );
}
