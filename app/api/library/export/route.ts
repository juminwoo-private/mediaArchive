import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { toLocalDateString } from "@/lib/local-date";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/**
 * 라이브러리 정보 내보내기(JSON): 영상 목록(제목·출처·인물·태그·메모·파일 경로 등), 인물, 태그,
 * 내 재생목록·즐겨찾기. 비밀번호 등 계정 정보는 포함하지 않는다.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const [medias, persons, tags, playlists, favorites] = await Promise.all([
    prisma.media.findMany({
      where: visibleMediaWhere(user),
      orderBy: { createdAt: "asc" },
      include: { person: { select: { name: true } }, tags: { select: { tag: { select: { name: true } } } } },
    }),
    prisma.person.findMany({ where: { OR: [{ medias: { none: {} } }, { medias: { some: visibleMediaWhere(user) } }] }, select: { name: true } }),
    prisma.tag.findMany({ where: { OR: [{ medias: { none: {} } }, { medias: { some: { media: visibleMediaWhere(user) } } }] }, select: { name: true } }),
    prisma.playlist.findMany({
      where: { userId: user.id },
      include: { items: { where: { media: visibleMediaWhere(user) }, orderBy: { position: "asc" }, select: { mediaId: true } } },
    }),
    prisma.favorite.findMany({ where: { userId: user.id, media: visibleMediaWhere(user) }, select: { mediaId: true } }),
  ]);

  const data = {
    exportedAt: new Date().toISOString(),
    media: medias.map(m => ({
      id: m.id,
      title: m.title,
      isHidden: m.isHidden,
      sourceUrl: m.sourceUrl,
      filePath: m.filePath,
      thumbnailPath: m.thumbnailPath,
      person: m.person?.name ?? null,
      tags: m.tags.map(t => t.tag.name),
      memo: m.memo,
      lyrics: m.lyrics,
      lyricsOffsetMs: m.lyricsOffsetMs,
      recordedAt: m.recordedAt,
      createdAt: m.createdAt,
      viewCount: m.viewCount,
      durationSec: m.durationSec,
      width: m.width,
      height: m.height,
      fileSize: m.fileSize,
    })),
    persons: persons.map(p => p.name),
    tags: tags.map(t => t.name),
    playlists: playlists.map(p => ({ name: p.name, mediaIds: p.items.map(i => i.mediaId) })),
    favorites: favorites.map(f => f.mediaId),
  };

  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="media-archive-${toLocalDateString()}.json"`,
    },
  });
}
