import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_SORT, RESOLUTION_FILTERS, type LibraryFilter } from "@/lib/media-filter";
import { compileMediaSearch } from "@/lib/korean-search";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { VisitVideoFilter } from "@/lib/visit-summary";
import type { SessionUser } from "@/lib/api-auth";
import { refreshLibrarySearch } from "@/lib/library-search";
import { resolveMediaPath } from "@/lib/media-files";
import { isNetworkPath } from "@/lib/media-storage";
import { isExternalLinkPath } from "@/lib/external-media";

export function visitVideosWhere({ since, until, artistId }: VisitVideoFilter): Prisma.MediaWhereInput {
  return {
    type: "VIDEO",
    createdAt: { gt: new Date(since), lte: new Date(until) },
    ...(artistId && { personId: artistId }),
  };
}

export function libraryWhere(filter: LibraryFilter, user: SessionUser | null): Prisma.MediaWhereInput {
  const search = compileMediaSearch(filter.q);
  const watched = filter.watched || search.watched;
  const conditions: Prisma.MediaWhereInput[] = [visibleMediaWhere(user)];
  if (filter.visitVideos) conditions.push(visitVideosWhere(filter.visitVideos));
  if (filter.person) conditions.push({ person: { name: filter.person } });
  if (filter.tag) conditions.push({ tags: { some: { tag: { name: filter.tag } } } });
  if (filter.days) conditions.push({ createdAt: { gte: new Date(Date.now() - filter.days * 86400_000) } });
  if (search.created) conditions.push({ createdAt: { gte: search.created.from, lt: search.created.until } });
  if ((filter.fav || watched) && !user) conditions.push({ id: { in: [] } });
  if (filter.fav && user) conditions.push({ favorites: { some: { userId: user.id } } });
  const watching = { userId: user?.id, completed: false, position: { gte: 15 }, duration: { gt: 0 } };
  if (watched === "watching" && user) conditions.push({ watchProgress: { some: watching } });
  if (watched === "watched" && user) conditions.push({ watchProgress: { some: { userId: user.id, completed: true } } });
  if (watched === "unwatched" && user) conditions.push({ NOT: { watchProgress: { some: { userId: user.id, OR: [{ completed: true }, watching] } } } });
  const res = RESOLUTION_FILTERS.find(r => r.value === (filter.res || search.res));
  if (res) conditions.push({ height: { gte: res.min, ...(Number.isFinite(res.max) ? { lte: res.max } : {}) } });
  if (filter.source === "link") conditions.push({ filePath: "" });
  if (filter.source === "local") conditions.push({ NOT: { filePath: "" } });
  for (const term of search.clauses) {
    const any = term.any.map(({ kind, text }) => kind === "text"
      ? { slot: { gte: 0 }, text: { contains: text } }
      : { slot: { lt: -2 }, text: { startsWith: kind + ":", contains: text } });
    const match: Prisma.MediaWhereInput = { searchFields: { some: { OR: any } } };
    conditions.push(term.exclude ? { NOT: match } : match);
  }
  return { AND: conditions };
}

export const libraryItemSelect = {
  id: true, title: true, type: true, thumbnailPath: true, sourceUrl: true, createdAt: true, recordedAt: true,
  viewCount: true, durationSec: true, fileSize: true, width: true, height: true, userId: true, isHidden: true, memo: true,
  person: { select: { id: true, name: true, profileImage: true } },
  tags: { select: { tagId: true, tag: { select: { name: true } } } },
  markers: { select: { label: true, startSec: true }, orderBy: { startSec: "asc" as const } },
  _count: { select: { comments: true } },
} satisfies Prisma.MediaSelect;

export const libraryItemDbSelect = {
  ...libraryItemSelect,
  filePath: true,
} satisfies Prisma.MediaSelect;

type LibraryItemRow = Prisma.MediaGetPayload<{ select: typeof libraryItemDbSelect }>;

/** 서버 전용 filePath를 클라이언트로 넘기지 않고 링크 및 NAS 여부만 노출한다. */
export function toLibraryItem<T extends { filePath: string }>(row: T): Omit<T, "filePath"> & { isExternal: boolean; isNas: boolean } {
  const { filePath, ...rest } = row;
  const isExternal = isExternalLinkPath(filePath);
  return { ...rest, isExternal, isNas: !isExternal && isNetworkPath(resolveMediaPath(filePath)) };
}

export function libraryOrderBy(sort: string): Prisma.MediaOrderByWithRelationInput[] {
  const [field, order] = sort.split("_");
  const direction = order === "asc" ? "asc" : "desc";
  const sortable = ["createdAt", "recordedAt", "viewCount", "durationSec", "fileSize", "height"];
  return [{ [sortable.includes(field) ? field : "createdAt"]: direction }, { createdAt: "desc" }, { id: "asc" }];
}

const HOME_SAMPLE_SIZE = 120;

export async function queryLibrary(
  filter: LibraryFilter, user: SessionUser | null, page = 1, pageSize = 24,
  options?: { homeSample?: "first-page" | "all-pages" },
) {
  if (compileMediaSearch(filter.q).clauses.length) await refreshLibrarySearch();
  const where = libraryWhere(filter, user);
  const orderBy = libraryOrderBy(filter.sort);
  const size = Math.min(120, Math.max(1, Math.floor(pageSize)));
  const total = await prisma.media.count({ where });
  const currentPage = Math.min(Math.max(1, Math.floor(page)), Math.max(1, Math.ceil(total / size)));
  if (!total) return { items: [], total, page: currentPage, pageSize: size };
  if (options?.homeSample && filter.sort === DEFAULT_SORT && currentPage === 1) {
    const rows = await prisma.media.findMany({ where, orderBy, select: libraryItemDbSelect, take: HOME_SAMPLE_SIZE });
    const homeSample = rows.map(toLibraryItem);
    return { items: homeSample.slice(0, size), total, page: currentPage, pageSize: size, homeSample };
  }
  const homeSample: LibraryItemRow[] | PromiseLike<LibraryItemRow[]> = options?.homeSample === "all-pages"
    ? prisma.media.findMany({ where: visibleMediaWhere(user), orderBy: libraryOrderBy(DEFAULT_SORT), select: libraryItemDbSelect, take: HOME_SAMPLE_SIZE })
    : [];
  const [rows, sample] = await Promise.all([
    prisma.media.findMany({ where, orderBy, select: libraryItemDbSelect, skip: (currentPage - 1) * size, take: size }),
    homeSample,
  ]);
  return { items: rows.map(toLibraryItem), total, page: currentPage, pageSize: size, ...(sample.length && { homeSample: sample.map(toLibraryItem) }) };
}
