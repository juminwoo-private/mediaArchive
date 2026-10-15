import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseSearchQuery, RESOLUTION_FILTERS, type LibraryFilter } from "@/lib/media-filter";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { SessionUser } from "@/lib/api-auth";

export function libraryWhere(filter: LibraryFilter, user: SessionUser | null): Prisma.MediaWhereInput {
  const conditions: Prisma.MediaWhereInput[] = [visibleMediaWhere(user)];
  if (filter.person) conditions.push({ person: { name: filter.person } });
  if (filter.tag) conditions.push({ tags: { some: { tag: { name: filter.tag } } } });
  if (filter.days) conditions.push({ createdAt: { gte: new Date(Date.now() - filter.days * 86400_000) } });
  if ((filter.fav || filter.watched) && !user) conditions.push({ id: { in: [] } });
  if (filter.fav && user) conditions.push({ favorites: { some: { userId: user.id } } });
  const watching = { userId: user?.id, completed: false, position: { gte: 15 }, duration: { gt: 0 } };
  if (filter.watched === "watching" && user) conditions.push({ watchProgress: { some: watching } });
  if (filter.watched === "watched" && user) conditions.push({ watchProgress: { some: { userId: user.id, completed: true } } });
  if (filter.watched === "unwatched" && user) conditions.push({ NOT: { watchProgress: { some: { userId: user.id, OR: [{ completed: true }, watching] } } } });
  const res = RESOLUTION_FILTERS.find(r => r.value === filter.res);
  if (res) conditions.push({ height: { gte: res.min, ...(Number.isFinite(res.max) ? { lte: res.max } : {}) } });
  for (const term of parseSearchQuery(filter.q).slice(0, 30)) {
    const any: Prisma.MediaWhereInput[] = term.any.slice(0, 20).flatMap(text => [{ title: { contains: text } }, { AND: [{ memo: { not: null } }, { memo: { contains: text } }] }, { person: { is: { name: { contains: text } } } }, { tags: { some: { tag: { name: { contains: text } } } } }, { markers: { some: { label: { contains: text } } } }]);
    conditions.push(term.exclude ? { NOT: { OR: any } } : { OR: any });
  }
  return { AND: conditions };
}

export const libraryItemSelect = {
  id: true, title: true, thumbnailPath: true, sourceUrl: true, createdAt: true, recordedAt: true,
  viewCount: true, durationSec: true, fileSize: true, height: true, userId: true, memo: true,
  person: { select: { id: true, name: true, profileImage: true } },
  tags: { select: { tagId: true, tag: { select: { name: true } } } },
  markers: { select: { label: true, startSec: true }, orderBy: { startSec: "asc" as const } },
  _count: { select: { comments: true } },
} satisfies Prisma.MediaSelect;

export async function queryLibrary(filter: LibraryFilter, user: SessionUser | null, page = 1, pageSize = 24) {
  const where = libraryWhere(filter, user);
  const [field, order] = filter.sort.split("_");
  const direction = order === "asc" ? "asc" : "desc";
  const sortable = ["createdAt", "recordedAt", "viewCount", "durationSec", "fileSize", "height"];
  const orderBy: Prisma.MediaOrderByWithRelationInput[] = [{ [sortable.includes(field) ? field : "createdAt"]: direction }, { createdAt: "desc" }, { id: "asc" }];
  const size = Math.min(120, Math.max(1, Math.floor(pageSize)));
  const total = await prisma.media.count({ where });
  const currentPage = Math.min(Math.max(1, Math.floor(page)), Math.max(1, Math.ceil(total / size)));
  const items = await prisma.media.findMany({ where, orderBy, select: libraryItemSelect, skip: (currentPage - 1) * size, take: size });
  return { items, total, page: currentPage, pageSize: size };
}
