import { compileMediaSearch, matchesSearchClauses } from "./korean-search";
import type { SearchTerm } from "./korean-search";
import { visitTimestamp, type VisitVideoFilter } from "./visit-summary";
export { normalizeText, parseSearchQuery } from "./korean-search";
export type { SearchTerm } from "./korean-search";

// 라이브러리(홈) 목록과 재생 화면의 이전/다음 영상이 같은 검색·필터·정렬 규칙을 쓰도록 한 곳에 모은다.
// 필터 상태는 주소(쿼리스트링)에 담아 뒤로 가기·새로고침·재생 화면 이동 후에도 유지한다.

export const SORT_OPTIONS = [
  { value: "createdAt_desc", label: "최근 추가순" },
  { value: "createdAt_asc", label: "오래된 추가순" },
  { value: "viewCount_desc", label: "조회수 높은순" },
  { value: "viewCount_asc", label: "조회수 낮은순" },
  { value: "recordedAt_desc", label: "최근 날짜순" },
  { value: "recordedAt_asc", label: "오래된 날짜순" },
  { value: "durationSec_desc", label: "길이 긴순" },
  { value: "durationSec_asc", label: "길이 짧은순" },
  { value: "fileSize_desc", label: "용량 큰순" },
  { value: "fileSize_asc", label: "용량 작은순" },
  { value: "height_desc", label: "해상도 높은순" },
  { value: "height_asc", label: "해상도 낮은순" },
] as const;

export type SortValue = (typeof SORT_OPTIONS)[number]["value"];
export const DEFAULT_SORT: SortValue = "createdAt_desc";
export const BINDER_PAGE_SIZE = 9;

// 로그인 사용자의 시청 상태 (기록 없음·잠깐 열어 봄 = 안 본, 이어볼 위치 있음 = 보는 중, 끝까지 봄 = 다 본)
export const WATCH_STATES = [
  { value: "unwatched", label: "안 본" },
  { value: "watching", label: "보는 중" },
  { value: "watched", label: "다 본" },
] as const;

export type WatchState = (typeof WATCH_STATES)[number]["value"];

// 해상도(영상 높이) 구간. 높이를 모르는 영상은 어느 구간에도 들지 않는다
export const RESOLUTION_FILTERS = [
  { value: "sd", label: "720p 이하", min: 1, max: 720 },
  { value: "fhd", label: "1080p", min: 721, max: 1080 },
  { value: "qhd", label: "1440p", min: 1081, max: 2159 },
  { value: "uhd", label: "4K 이상", min: 2160, max: Infinity },
] as const;

export type ResolutionFilter = (typeof RESOLUTION_FILTERS)[number]["value"];

// 저장 방식(로컬 소장 파일 / 링크 전용) 필터
export const SOURCE_FILTERS = [
  { value: "local", label: "소장 파일" },
  { value: "link", label: "링크 전용" },
] as const;

export type SourceFilter = (typeof SOURCE_FILTERS)[number]["value"];

export interface LibraryFilter {
  visitVideos?: VisitVideoFilter;
  /** 최근 N일 이내 추가 (스마트 목록). 0 또는 생략 = 전체 */
  days?: number;
  q: string;
  person: string;
  tag: string;
  sort: SortValue;
  /** 즐겨찾기만 보기 */
  fav: boolean;
  /** 시청 상태로 거르기 ("" = 전체) */
  watched: WatchState | "";
  /** 해상도로 거르기 ("" = 전체) */
  res: ResolutionFilter | "";
  /** 저장 방식으로 거르기 ("" = 전체) */
  source: SourceFilter | "";
}

export const EMPTY_FILTER: LibraryFilter = { q: "", person: "", tag: "", sort: DEFAULT_SORT, fav: false, watched: "", res: "", source: "" };

export interface FilterableMedia {
  title: string;
  type?: string;
  memo?: string | null;
  createdAt: string | Date;
  recordedAt?: string | Date | null;
  viewCount: number;
  durationSec?: number | null;
  fileSize?: number | null;
  height?: number | null;
  isExternal?: boolean;
  filePath?: string | null;
  isFavorite?: boolean;
  watchState?: WatchState;
  person?: { id?: string; name: string } | null;
  tags?: { tag: { name: string } }[];
  /** 구간·챕터 이름과 시작 시각 (검색에서 장면 찾기) */
  markers?: SceneMarker[];
}

export interface SceneMarker {
  label: string;
  startSec: number;
}

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

function isSortValue(value: string): value is SortValue {
  return SORT_OPTIONS.some(o => o.value === value);
}

function isWatchState(value: string): value is WatchState {
  return WATCH_STATES.some(o => o.value === value);
}

function isResolutionFilter(value: string): value is ResolutionFilter {
  return RESOLUTION_FILTERS.some(o => o.value === value);
}

function isSourceFilter(value: string): value is SourceFilter {
  return SOURCE_FILTERS.some(o => o.value === value);
}

function firstParam(params: SearchParamsRecord, key: string): string {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** 페이지의 searchParams에서 필터를 읽는다. 잘못된 정렬 값은 기본값으로 */
export function parseLibraryFilter(params: SearchParamsRecord): LibraryFilter {
  const sort = firstParam(params, "sort");
  const watched = firstParam(params, "watched");
  const res = firstParam(params, "res");
  const source = firstParam(params, "source");
  const since = visitTimestamp(firstParam(params, "visitSince"));
  const until = visitTimestamp(firstParam(params, "visitUntil"));
  const artistId = firstParam(params, "visitArtist");
  return {
    ...(since && until && since < until && { visitVideos: { since, until, ...(artistId && { artistId }) } }),
    ...(Number(firstParam(params, "days")) > 0 ? { days: Math.min(3650, Math.floor(Number(firstParam(params, "days")))) } : {}),
    q: firstParam(params, "q"),
    person: firstParam(params, "person"),
    tag: firstParam(params, "tag"),
    sort: isSortValue(sort) ? sort : DEFAULT_SORT,
    fav: firstParam(params, "fav") === "1",
    watched: isWatchState(watched) ? watched : "",
    res: isResolutionFilter(res) ? res : "",
    source: isSourceFilter(source) ? source : "",
  };
}

/** 필터를 쿼리스트링으로 만든다. 기본값은 생략해 주소를 짧게 유지하며, 필터가 없으면 "" */
export function toLibraryQuery(filter: LibraryFilter, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (filter.visitVideos) {
    params.set("visitSince", String(filter.visitVideos.since));
    params.set("visitUntil", String(filter.visitVideos.until));
    if (filter.visitVideos.artistId) params.set("visitArtist", filter.visitVideos.artistId);
  }
  if (filter.days && filter.days > 0) params.set("days", String(filter.days));
  if (filter.q) params.set("q", filter.q);
  if (filter.person) params.set("person", filter.person);
  if (filter.tag) params.set("tag", filter.tag);
  if (filter.fav) params.set("fav", "1");
  if (filter.watched) params.set("watched", filter.watched);
  if (filter.res) params.set("res", filter.res);
  if (filter.source) params.set("source", filter.source);
  if (filter.sort !== DEFAULT_SORT) params.set("sort", filter.sort);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  const query = params.toString();
  return query ? `?${query}` : "";
}

const toTime = (value?: string | Date | null) => (value ? new Date(value).getTime() : 0);

/** 검색어가 구간·챕터 이름에 맞으면 그 장면 (가장 앞선 것). 결과 카드에 "그 장면부터 재생"으로 보여 준다 */
export function findMatchedMarker(markers: SceneMarker[] | undefined, query: string | SearchTerm[]): SceneMarker | undefined {
  if (!markers?.length) return undefined;
  const clauses = typeof query === "string" ? compileMediaSearch(query).clauses :
    query.map(term => ({ exclude: term.exclude, any: term.any.map(text => ({ kind: "text" as const, text })) }));
  const wanted = clauses.filter(term => !term.exclude);
  if (!wanted.length) return undefined;
  return markers.find(marker => wanted.some(term => matchesSearchClauses([marker.label], [term])));
}

type SortField = "createdAt" | "viewCount" | "recordedAt" | "durationSec" | "fileSize" | "height";

export function filterAndSortMedia<T extends FilterableMedia>(list: T[], filter: LibraryFilter): T[] {
  const now = Date.now();
  const search = compileMediaSearch(filter.q, { now });
  const watched = filter.watched || search.watched;
  const res = RESOLUTION_FILTERS.find(r => r.value === (filter.res || search.res));
  const filtered = list.filter(m => {
    if (filter.visitVideos) {
      const created = toTime(m.createdAt);
      const { since, until, artistId } = filter.visitVideos;
      if (m.type !== "VIDEO" || !(created > since && created <= until) || (artistId && m.person?.id !== artistId)) return false;
    }
    if (filter.days && toTime(m.createdAt) < now - filter.days * 86400_000) return false;
    if (filter.fav && !m.isFavorite) return false;
    if (watched && m.watchState !== watched) return false;
    if (res && !(m.height && m.height >= res.min && m.height <= res.max)) return false;
    if (filter.source) {
      const external = m.isExternal ?? !(m.filePath && m.filePath.trim());
      if (filter.source === "link" && !external) return false;
      if (filter.source === "local" && external) return false;
    }
    if (filter.person && m.person?.name !== filter.person) return false;
    if (filter.tag && !m.tags?.some(mt => mt.tag.name === filter.tag)) return false;
    if (search.created) {
      const created = toTime(m.createdAt);
      if (!(created >= search.created.from.getTime() && created < search.created.until.getTime())) return false;
    }
    if (search.clauses.length === 0) return true;
    // 제목·인물·태그·메모·구간·챕터 이름 중 어디든 들어 있으면 맞음
    const fields = [
      m.title ?? "", m.person?.name ?? "", ...(m.tags?.map(mt => mt.tag.name) ?? []), m.memo ?? "", ...(m.markers?.map(mk => mk.label) ?? []),
    ];
    return matchesSearchClauses(fields, search.clauses);
  });

  const [field, order] = filter.sort.split("_") as [SortField, "asc" | "desc"];
  const valueOf = (m: T): number =>
    field === "createdAt" || field === "recordedAt" ? toTime(m[field]) : (m[field] ?? 0);
  const direction = order === "asc" ? 1 : -1;
  return filtered.sort((a, b) => (valueOf(a) - valueOf(b)) * direction);
}
