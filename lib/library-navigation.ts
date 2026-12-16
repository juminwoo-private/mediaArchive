import { BINDER_PAGE_SIZE, parseLibraryFilter, toLibraryQuery, type SearchParamsRecord } from "./media-filter";

export function libraryPagingQuery(page: unknown, size: unknown): Record<string, string> {
  const pageNumber = typeof page === "string" && /^\d+$/.test(page) ? Number(page) : page;
  const pageSize = typeof size === "string" && /^\d+$/.test(size) ? Number(size) : size;
  return {
    ...(typeof pageNumber === "number" && Number.isSafeInteger(pageNumber) && pageNumber > 1 ? { page: String(pageNumber) } : {}),
    ...(pageSize === BINDER_PAGE_SIZE || pageSize === 48 || pageSize === 96 ? { size: String(pageSize) } : {}),
  };
}

export function playbackLibraryReturn(query: SearchParamsRecord) {
  const extra = libraryPagingQuery(query.page, query.size);
  return (query.from === "library" ? "/library" : "/") + toLibraryQuery(parseLibraryFilter(query), extra);
}

export function safePlaybackReturn(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const path = value.split("?")[0];
  if (path === "/" || path === "/library" || path === "/stats" || path === "/history" || path === "/discover/stages" || /^\/playlists\/[a-z0-9_-]+$/i.test(path)) {
    return value;
  }
}
