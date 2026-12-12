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
const withPreview: Prisma.MediaWhereInput = { OR: [{ thumbnailPath: { not: null } }, { type: "IMAGE" }] };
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
  const term = query.replace(/^#\s*/, "").normalize("NFC").toLowerCase();
  if (!term) return [];
  const contains = { contains: term };
  const useFallback = /^[ㄱ-ㅎ\u1100-\u1112\s]+$/u.test(term) || /^[a-z][a-z0-9 .'-]*$/i.test(term);

  async function people(): Promise<CommandResult[]> {
    const visiblePeople = { medias: { some: visible } };
    const options = {
      select: { id: true, name: true, profileImage: true, medias: {
        where: { AND: [visible, withPreview] }, select: previewFields, orderBy: newest, take: 1,
      } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    } satisfies Prisma.PersonFindManyArgs;
    const direct = await prisma.person.findMany({ ...options, where: { ...visiblePeople, name: contains }, take: GROUP_LIMIT });
    const fallback = useFallback && direct.length < GROUP_LIMIT ?
      await prisma.person.findMany({ ...options, where: visiblePeople, take: FALLBACK_LIMIT }) : [];
    return mergeMatches(direct, fallback, row => matches(row.name, term)).map(row => ({
      kind: "person", label: row.name, href: `/persons/${row.id}`, image: personImageSrc(row) ?? preview(row.medias[0]),
    }));
  }

  async function media(): Promise<CommandResult[]> {
    const options = {
      select: { ...previewFields, title: true, person: { select: { name: true } } },
      orderBy: newest,
    } satisfies Prisma.MediaFindManyArgs;
    const direct = await prisma.media.findMany({
      ...options, where: { AND: [visible, { OR: [{ title: contains }, { person: { name: contains } }] }] }, take: GROUP_LIMIT,
    });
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
    const direct = await prisma.playlist.findMany({ ...options, where: { userId, name: contains }, take: GROUP_LIMIT });
    const fallback = useFallback && direct.length < GROUP_LIMIT ?
      await prisma.playlist.findMany({ ...options, where: { userId }, take: FALLBACK_LIMIT }) : [];
    return mergeMatches(direct, fallback, row => matches(row.name, term)).map(row => ({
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
    const direct = await prisma.tag.findMany({ ...options, where: { ...visibleTags, name: contains }, take: GROUP_LIMIT });
    const fallback = useFallback && direct.length < GROUP_LIMIT ?
      await prisma.tag.findMany({ ...options, where: visibleTags, take: FALLBACK_LIMIT }) : [];
    return mergeMatches(direct, fallback, row => matches(row.name, term)).map(row => ({
      kind: "tag", label: `#${row.name}`, href: `/library?${new URLSearchParams({ tag: row.name })}`, image: preview(row.medias[0]?.media),
    }));
  }

  if (tagOnly) return tags();
  const groups = await Promise.all([people(), media(), user ? playlists(user.id) : [], tags()]);
  return groups.flat();
}
