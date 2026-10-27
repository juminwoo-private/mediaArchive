import { DEFAULT_SORT, parseLibraryFilter, RESOLUTION_FILTERS, SORT_OPTIONS, WATCH_STATES } from "@/lib/media-filter";

export interface PlaylistSummary {
  id: string;
  name: string;
  count: number;
  cover: string | null;
  firstMediaId: string | null;
}
export interface SmartPlaylistSummary extends PlaylistSummary { query: string; }

export function smartPlaylistConditions(query: string): string[] {
  const filter = parseLibraryFilter(Object.fromEntries(new URLSearchParams(query)));
  const labels: string[] = [];
  if (filter.person) labels.push(`인물: ${filter.person}`);
  if (filter.q) labels.push(`검색: ${filter.q}`);
  if (filter.tag) labels.push(`태그: ${filter.tag}`);
  if (filter.watched) labels.push(`${WATCH_STATES.find(item => item.value === filter.watched)!.label} 영상`);
  if (filter.days) labels.push(`최근 ${filter.days}일 추가`);
  if (filter.fav) labels.push("즐겨찾기만");
  if (filter.res) labels.push(RESOLUTION_FILTERS.find(item => item.value === filter.res)!.label);
  if (filter.sort !== DEFAULT_SORT) labels.push(SORT_OPTIONS.find(item => item.value === filter.sort)!.label);
  return labels.length ? labels : ["전체 영상"];
}

export const smartPlaylistPlayQuery = (query: string) => {
  const params = new URLSearchParams(query); params.set("from", "library");
  return `?${params.toString()}`;
};
