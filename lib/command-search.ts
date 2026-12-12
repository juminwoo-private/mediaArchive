import type { Prisma } from "@prisma/client";
import type { SessionUser } from "@/lib/api-auth";
import type { CommandResult } from "@/lib/command-search-shared";
import { matchesSceneLabel } from "@/lib/highlight";
import { hasHangul, romanMatchKey } from "@/lib/korean-romanize";
import { getThumbnailSrc, personImageSrc } from "@/lib/media-url";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";

const GROUP_LIMIT = 4;
const FALLBACK_LIMIT = 250;
const previewFields = { id: true, thumbnailPath: true, type: true } as const;
const withPreview: Prisma.MediaWhereInput = {
  OR: [{ AND: [{ thumbnailPath: { not: null } }, { thumbnailPath: { not: "" } }] }, { type: "IMAGE" }],
};
const newest = [{ createdAt: "desc" }, { id: "asc" }] satisfies Prisma.MediaOrderByWithRelationInput[];

function preview(media?: { id: string; thumbnailPath: string | null; type: string }) {
  if (!media) return null;
  return getThumbnailSrc(media.id, media.thumbnailPath) ??
    (media.type === "IMAGE" ? `/api/stream?${new URLSearchParams({ id: media.id })}` : null);
}

function matches(label: string, query: string) {
  if (matchesSceneLabel(label, query)) return true;
  const foldedQuery = romanMatchKey(query);
  return Boolean(/^[a-z][a-z0-9 .'-]*$/i.test(query) && foldedQuery && hasHangul(label) &&
    romanMatchKey(label).includes(foldedQuery));
}

function mergeMatches<T extends { id: string }>(direct: T[], fallback: T[], match: (row: T) => boolean) {
  const unique = new Map([...direct, ...fallback.filter(match)].map(row => [row.id, row]));
  return [...unique.values()].slice(0, GROUP_LIMIT);
}

export async function searchCommands(query: string, user: SessionUser | null): Promise<CommandResult[]> {
  const visible = visibleMediaWhere(user);
  const tagOnly = query.startsWith("#");
  const rawTerm = query.replace(/^#\s*/, "").normalize("NFC").trim();
  const term = rawTerm.toLowerCase();
  if (!term) return [];
  const upperTerm = rawTerm.toUpperCase();
  const nonAsciiCase = /[^\u0000-\u007f]/.test(rawTerm) && upperTerm !== term;
  const nameFilter = { contains: term } satisfies Prisma.StringFilter;
  const useFallback = nonAsciiCase || /^[ㄱ-ㅎ\u1100-\u1112\s]+$/u.test(term) || /^[a-z][a-z0-9 .'-]*$/i.test(term);

  async function people(): Promise<CommandResult[]> {
    const visiblePeople = { medias: { some: visible } };
    const options = {
      select: { id: true, name: true, profileImage: true, medias: {
        where: { AND: [visible, withPreview] }, select: previewFields, orderBy: newest, take: 1,
      } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    } satisfies Prisma.PersonFindManyArgs;
    const whereDirect = nonAsciiCase
      ? { ...visiblePeople, OR: [{ name: { contains: term } }, { name: { contains: rawTerm } }, { name: { contains: upperTerm } }] }
      : { ...visiblePeople, name: nameFilter };
    const direct = await prisma.person.findMany({ ...options, where: whereDirect, take: GROUP_LIMIT });
    let extra: typeof direct = [];
    if (useFallback && direct.length < GROUP_LIMIT) {
      const directIds = new Set(direct.map(row => row.id));
      const candidates = await prisma.person.findMany({
        select: { id: true, name: true },
        where: visiblePeople,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: FALLBACK_LIMIT,
      });
      const hitIds = candidates
        .filter(row => !directIds.has(row.id) && matches(row.name, term))
        .slice(0, GROUP_LIMIT - direct.length)
        .map(row => row.id);
      if (hitIds.length) {
        extra = await prisma.person.findMany({ ...options, where: { id: { in: hitIds } } });
      }
    }
    return [...direct, ...extra].slice(0, GROUP_LIMIT).map(row => ({
      kind: "person", label: row.name, href: `/persons/${row.id}`, image: personImageSrc(row) ?? preview(row.medias[0]),
    }));
  }

  async function media(): Promise<CommandResult[]> {
    const options = {
      select: { ...previewFields, title: true, person: { select: { name: true } } },
      orderBy: newest,
    } satisfies Prisma.MediaFindManyArgs;
    const whereDirect = nonAsciiCase
      ? {
          AND: [
            visible,
            {
              OR: [
                { title: { contains: term } },
                { title: { contains: rawTerm } },
                { title: { contains: upperTerm } },
                { person: { name: { contains: term } } },
                { person: { name: { contains: rawTerm } } },
                { person: { name: { contains: upperTerm } } },
              ],
            },
          ],
        }
      : { AND: [visible, { OR: [{ title: nameFilter }, { person: { name: nameFilter } }] }] };
    const direct = await prisma.media.findMany({ ...options, where: whereDirect, take: GROUP_LIMIT });
    const fallback = useFallback && direct.length < GROUP_LIMIT ?
      await prisma.media.findMany({ ...options, where: visible, take: FALLBACK_LIMIT }) : [];
    return mergeMatches(direct, fallback, row => matches(row.title, term) || matches(row.person?.name ?? "", term)).map(row => ({
      kind: "media", label: row.title, href: `/play/${row.id}`, image: preview(row), detail: row.person?.name ?? (row.type === "IMAGE" ? "사진" : "영상"),
    }));
  }

  async function playlists(userId: string): Promise<CommandResult[]> {
    const options = {
      select: { id: true, name: true, items: {
        where: { media: { AND: [visible, withPreview] } }, select: { media: { select: previewFields } },
        orderBy: { position: "asc" }, take: 1,
      } },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    } satisfies Prisma.PlaylistFindManyArgs;
    const whereDirect = nonAsciiCase
      ? { userId, OR: [{ name: { contains: term } }, { name: { contains: rawTerm } }] }
      : { userId, name: nameFilter };
    const direct = await prisma.playlist.findMany({ ...options, where: whereDirect, take: GROUP_LIMIT });
    let extra: typeof direct = [];
    if (useFallback && direct.length < GROUP_LIMIT) {
      const directIds = new Set(direct.map(row => row.id));
      const candidates = await prisma.playlist.findMany({
        select: { id: true, name: true },
        where: { userId },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: FALLBACK_LIMIT,
      });
      const hitIds = candidates
        .filter(row => !directIds.has(row.id) && matches(row.name, term))
        .slice(0, GROUP_LIMIT - direct.length)
        .map(row => row.id);
      if (hitIds.length) {
        extra = await prisma.playlist.findMany({ ...options, where: { id: { in: hitIds } } });
      }
    }
    return [...direct, ...extra].slice(0, GROUP_LIMIT).map(row => ({
      kind: "playlist", label: row.name, href: `/playlists/${row.id}`, image: preview(row.items[0]?.media),
    }));
  }

  async function tags(): Promise<CommandResult[]> {
    const visibleTags = { medias: { some: { media: visible } } };
    const options = {
      select: { id: true, name: true, medias: {
        where: { media: { AND: [visible, withPreview] } }, select: { media: { select: previewFields } },
        orderBy: { mediaId: "asc" }, take: 1,
      } },
      orderBy: { name: "asc" },
    } satisfies Prisma.TagFindManyArgs;
    const whereDirect = nonAsciiCase
      ? { ...visibleTags, OR: [{ name: { contains: term } }, { name: { contains: rawTerm } }] }
      : { ...visibleTags, name: nameFilter };
    const direct = await prisma.tag.findMany({ ...options, where: whereDirect, take: GROUP_LIMIT });
    let extra: typeof direct = [];
    if (useFallback && direct.length < GROUP_LIMIT) {
      const directIds = new Set(direct.map(row => row.id));
      const candidates = await prisma.tag.findMany({
        select: { id: true, name: true },
        where: visibleTags,
        orderBy: { name: "asc" },
        take: FALLBACK_LIMIT,
      });
      const hitIds = candidates
        .filter(row => !directIds.has(row.id) && matches(row.name, term))
        .slice(0, GROUP_LIMIT - direct.length)
        .map(row => row.id);
      if (hitIds.length) {
        extra = await prisma.tag.findMany({ ...options, where: { id: { in: hitIds } } });
      }
    }
    return [...direct, ...extra].slice(0, GROUP_LIMIT).map(row => ({
      kind: "tag", label: `#${row.name}`, href: `/library?${new URLSearchParams({ tag: row.name })}`, image: preview(row.medias[0]?.media),
    }));
  }

  if (tagOnly) return tags();
  const groups = await Promise.all([people(), media(), user ? playlists(user.id) : [], tags()]);
  return groups.flat();
}
