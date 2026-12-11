import { DEFAULT_SORT, parseLibraryFilter, RESOLUTION_FILTERS, SORT_OPTIONS, SOURCE_FILTERS, WATCH_STATES } from "@/lib/media-filter";
import { getThumbnailSrc } from "@/lib/media-url";
import type { Prisma } from "@prisma/client";

export const PLAYLIST_COVER_SAMPLE_SIZE = 8;

export function playlistCoverSample(visible: Prisma.MediaWhereInput) {
  return {
    where: { media: visible },
    orderBy: { position: "asc" },
    take: PLAYLIST_COVER_SAMPLE_SIZE,
    select: { media: { select: { id: true, thumbnailPath: true, person: { select: { id: true } } } } },
  } as const;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  count: number;
  covers: string[];
  firstMediaId: string | null;
}
export interface SmartPlaylistSummary extends PlaylistSummary { query: string; }

type CoverCandidate = {
  id: string;
  thumbnailPath: string | null;
  person: { id: string } | null;
};

export function playlistCoverImages(items: CoverCandidate[]): string[] {
  const covers: string[] = [];
  const people = new Set<string>();
  const paths = new Set<string>();
  for (const { id, thumbnailPath, person } of items) {
    if (!thumbnailPath || paths.has(thumbnailPath)) continue;
    const src = getThumbnailSrc(id, thumbnailPath);
    if (!src) continue;
    if (!person) {
      if (covers.length === 0) return [src];
      continue;
    }
    if (people.has(person.id)) continue;
    covers.push(src);
    paths.add(thumbnailPath);
    people.add(person.id);
    if (covers.length === 3) break;
  }
  return covers;
}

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
  if (filter.source) labels.push(SOURCE_FILTERS.find(item => item.value === filter.source)!.label);
  if (filter.sort !== DEFAULT_SORT) labels.push(SORT_OPTIONS.find(item => item.value === filter.sort)!.label);
  return labels.length ? labels : ["전체 영상"];
}

export const smartPlaylistPlayQuery = (query: string) => {
  const params = new URLSearchParams(query); params.set("from", "library");
  return `?${params.toString()}`;
};
