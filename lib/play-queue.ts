import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { getExternalPlaybackInfo, isExternalLinkPath } from "@/lib/external-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { libraryOrderBy, libraryWhere } from "@/lib/library-query";
import { refreshLibrarySearch } from "@/lib/library-search";
import { libraryPagingQuery, playbackLibraryReturn, safePlaybackReturn } from "@/lib/library-navigation";
import { EMPTY_FILTER, parseLibraryFilter, parseSearchQuery, toLibraryQuery, type SearchParamsRecord } from "@/lib/media-filter";

export const QUEUE_WINDOW_RADIUS = 40;

export interface QueueWindowItem {
  id: string;
  title: string;
  poster?: string;
  externalKind?: "youtube" | "direct-video" | "external-page";
  directUrl?: string;
  /** 유튜브 링크 영상의 원본 주소 (작은 창에서 다음 영상으로 바로 바꿔 틀 때 씀) */
  youtubeUrl?: string;
}

export interface QueueWindow {
  items: QueueWindowItem[];
  listQuery: string;
  hasPrevBeyond: boolean;
  hasNextBeyond: boolean;
  total: number;
}

export interface QueueNeighbor {
  id: string;
  title: string;
  thumbnailPath: string | null;
}

interface QueueRow {
  id: string;
  title: string;
  thumbnailPath: string | null;
  filePath: string;
  sourceUrl: string | null;
}

const QUEUE_ROW_SELECT = {
  id: true,
  title: true,
  thumbnailPath: true,
  filePath: true,
  sourceUrl: true,
} as const;

export function sliceQueueWindow<T>(list: readonly T[], centerIndex: number, radius = QUEUE_WINDOW_RADIUS) {
  const maxItems = radius * 2 + 1;
  if (list.length <= maxItems) {
    return {
      items: [...list],
      start: 0,
      end: list.length,
      hasPrevBeyond: false,
      hasNextBeyond: false,
      total: list.length,
    };
  }
  const clampedCenter = Math.max(0, Math.min(list.length - 1, centerIndex));
  const start = Math.max(0, Math.min(list.length - maxItems, clampedCenter - radius));
  const end = Math.min(list.length, start + maxItems);
  return {
    items: list.slice(start, end),
    start,
    end,
    hasPrevBeyond: start > 0,
    hasNextBeyond: end < list.length,
    total: list.length,
  };
}

/** DB 행에서 서버 경로(`filePath`)는 숨기고 재생 방식(`externalKind`, `directUrl`)만 남긴다. */
export function toQueueWindowItem(item: {
  id: string;
  title: string;
  thumbnailPath: string | null;
  filePath?: string | null;
  isExternal?: boolean;
  sourceUrl?: string | null;
}): QueueWindowItem {
  const external = item.isExternal ?? isExternalLinkPath(item.filePath);
  const info = external ? getExternalPlaybackInfo(item.sourceUrl) : null;
  return {
    id: item.id,
    title: item.title,
    poster: getThumbnailSrc(item.id, item.thumbnailPath) ?? undefined,
    ...(info ? { externalKind: info.kind } : {}),
    ...(info?.kind === "direct-video" ? { directUrl: info.url } : {}),
    ...(info?.kind === "youtube" ? { youtubeUrl: info.sourceUrl } : {}),
  };
}

export function searchParamsFromQueryString(queryString: string): SearchParamsRecord {
  const clean = queryString.startsWith("?") ? queryString.slice(1) : queryString;
  const params = new URLSearchParams(clean);
  const record: SearchParamsRecord = {};
  for (const [key, value] of params.entries()) {
    record[key] = value;
  }
  return record;
}

const pickNeighbor = (row?: QueueRow): QueueNeighbor | null =>
  row ? { id: row.id, title: row.title, thumbnailPath: row.thumbnailPath } : null;

export interface LoadedPlayQueue {
  prevMedia: QueueNeighbor | null;
  nextMedia: QueueNeighbor | null;
  firstMedia?: QueueNeighbor | null;
  listQuery: string;
  queue: QueueWindow;
  back: { href: string; label: string };
  playlist?: {
    id: string;
    name: string;
    position: number;
    total: number;
    items: QueueNeighbor[];
  };
}

/**
 * 재생 화면 및 미니 플레이어 대기열 구간을 조회한다.
 * 전체 목록이 81개를 넘더라도 현재 위치 기준 앞뒤 구간과 경계 정보(`hasPrevBeyond`, `hasNextBeyond`)를 반환하며,
 * `edge: "start" | "end"` 요청 시 전체 목록의 처음/끝 구간으로 이어진다.
 */
export async function loadPlayQueueWindow(options: {
  currentId?: string;
  edge?: "start" | "end";
  query: SearchParamsRecord;
  user: SessionUser | null;
}): Promise<LoadedPlayQueue> {
  const { currentId, edge, query, user } = options;
  const playlistId = typeof query.list === "string" ? query.list : "";
  const savedReturn = safePlaybackReturn(query.return);
  const libraryHref = playbackLibraryReturn(query);
  let backHref = savedReturn ?? libraryHref;

  if (playlistId && user) {
    const playlist = await prisma.playlist.findUnique({
      where: { id: playlistId },
      include: {
        items: {
          where: { media: visibleMediaWhere(user) },
          orderBy: { position: "asc" },
          include: { media: { select: QUEUE_ROW_SELECT } },
        },
      },
    });
    if (playlist && playlist.userId === user.id) {
      const playlistHref = `/playlists/${encodeURIComponent(playlist.id)}`;
      backHref = savedReturn ?? playlistHref;
      const rows = playlist.items.map(i => i.media);
      const foundIndex = currentId ? rows.findIndex(r => r.id === currentId) : -1;
      if (edge || foundIndex >= 0 || !currentId) {
        const center = edge === "end" ? Math.max(0, rows.length - 1) : edge === "start" ? 0 : Math.max(0, foundIndex);
        const sliced = sliceQueueWindow(rows, center);
        const listQuery = `?${new URLSearchParams({ list: playlist.id, ...(savedReturn ? { return: savedReturn } : {}) })}`;
        return {
          prevMedia: foundIndex > 0 ? pickNeighbor(rows[foundIndex - 1]) : null,
          nextMedia: foundIndex >= 0 ? pickNeighbor(rows[foundIndex + 1]) : null,
          firstMedia: rows.length > 1 && rows[0].id !== currentId ? pickNeighbor(rows[0]) : null,
          listQuery,
          queue: {
            items: sliced.items.map(r => toQueueWindowItem(r)),
            listQuery,
            hasPrevBeyond: sliced.hasPrevBeyond,
            hasNextBeyond: sliced.hasNextBeyond,
            total: sliced.total,
          },
          back: { href: backHref, label: playbackBackLabel(backHref) },
          playlist: {
            id: playlist.id,
            name: playlist.name,
            position: foundIndex >= 0 ? foundIndex + 1 : 1,
            total: rows.length,
            items: rows.map(r => ({ id: r.id, title: r.title, thumbnailPath: r.thumbnailPath })),
          },
        };
      }
    }
  }

  const sourceFilter = parseLibraryFilter(query);
  let filter = sourceFilter;
  const queryIds = async (f: typeof filter) => {
    if (parseSearchQuery(f.q).length) await refreshLibrarySearch();
    const where = libraryWhere(f, user);
    const rows = await prisma.media.findMany({
      where,
      orderBy: libraryOrderBy(f.sort),
      select: { id: true },
    });
    return { where, rows };
  };

  let { where: activeWhere, rows: idRows } = await queryIds(filter);
  let index = currentId ? idRows.findIndex(r => r.id === currentId) : -1;
  if (!edge && currentId && index < 0 && toLibraryQuery(filter)) {
    filter = EMPTY_FILTER;
    ({ where: activeWhere, rows: idRows } = await queryIds(filter));
    index = idRows.findIndex(r => r.id === currentId);
  }

  const fromLibrary = query.from === "library";
  const listQuery = toLibraryQuery(filter, {
    ...(fromLibrary ? { from: "library" } : {}),
    ...libraryPagingQuery(query.page, query.size),
    ...(savedReturn || backHref !== libraryHref || filter !== sourceFilter ? { return: backHref } : {}),
  });
  const center = edge === "end"
    ? Math.max(0, idRows.length - 1)
    : edge === "start"
      ? 0
      : Math.max(0, index);
  const sliced = sliceQueueWindow(idRows, center);
  const prevId = index > 0 ? idRows[index - 1]?.id : undefined;
  const nextId = index >= 0 ? idRows[index + 1]?.id : undefined;
  const firstId = !edge && !nextId && idRows.length > 1 && idRows[0]?.id !== currentId ? idRows[0].id : undefined;
  const neededIds = [...new Set([
    ...sliced.items.map(r => r.id),
    ...(prevId ? [prevId] : []),
    ...(nextId ? [nextId] : []),
    ...(firstId ? [firstId] : []),
  ])];
  const detailRows = neededIds.length
    ? await prisma.media.findMany({
        where: { ...activeWhere, id: { in: neededIds } },
        select: QUEUE_ROW_SELECT,
      })
    : [];
  const rowById = new Map(detailRows.map(row => [row.id, row]));
  const windowRows = sliced.items
    .map(item => rowById.get(item.id))
    .filter((row): row is QueueRow => Boolean(row));

  return {
    prevMedia: pickNeighbor(prevId ? rowById.get(prevId) : undefined),
    nextMedia: pickNeighbor(nextId ? rowById.get(nextId) : undefined),
    firstMedia: pickNeighbor(firstId ? rowById.get(firstId) : undefined),
    listQuery,
    queue: {
      items: windowRows.map(r => toQueueWindowItem(r)),
      listQuery,
      hasPrevBeyond: sliced.hasPrevBeyond,
      hasNextBeyond: sliced.hasNextBeyond,
      total: sliced.total,
    },
    back: {
      href: backHref,
      label: playbackBackLabel(backHref),
    },
  };
}

function playbackBackLabel(href: string) {
  if (href.startsWith("/stats")) return "리포트로";
  if (href.startsWith("/history")) {
    const tab = new URLSearchParams(href.split("?")[1]).get("tab");
    return tab === "scenes" ? "명장면" : tab === "later" ? "나중에 볼" : "시청 기록";
  }
  if (href.startsWith("/discover/stages")) return "무대 도감";
  if (href.startsWith("/playlists/")) return "재생목록으로";
  if (href.startsWith("/library")) return "보관함으로";
  return "둘러보기로";
}
