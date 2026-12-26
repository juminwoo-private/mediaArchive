import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { normalizePlaylistName } from "@/lib/playlists";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { playlistCoverImages, playlistCoverSample } from "@/lib/playlist-display";

export const dynamic = "force-dynamic";

/** 내 재생목록. ?mediaId=… 를 주면 그 영상이 들어 있는지(contains)도 함께 알려준다 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { searchParams } = new URL(req.url);
  const mediaId = searchParams.get("mediaId");
  const withCovers = searchParams.get("covers") === "1";
  const visible = visibleMediaWhere(user);
  const listQuery = {
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { items: { where: { media: visible } } } } },
  } as const;

  const [playlists, membership] = await Promise.all([
    withCovers
      ? prisma.playlist.findMany({ ...listQuery, include: { ...listQuery.include, items: playlistCoverSample(visible) } })
        .then(rows => rows.map(({ items, ...playlist }) => ({ ...playlist, covers: playlistCoverImages(items.map(item => item.media)) })))
      : prisma.playlist.findMany(listQuery).then(rows => rows.map(playlist => ({ ...playlist, covers: undefined }))),
    mediaId ? prisma.playlistItem.findMany({
      where: { mediaId, media: visible, playlist: { userId: user.id } },
      select: { playlistId: true },
    }) : [],
  ]);
  const containing = new Set(membership.map(item => item.playlistId));
  return NextResponse.json({
    playlists: playlists.map(p => ({
      id: p.id,
      name: p.name,
      count: p._count.items,
      updatedAt: p.updatedAt,
      contains: mediaId ? containing.has(p.id) : undefined,
      covers: p.covers,
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const body = await req.json().catch(() => null);
  const normalized = normalizePlaylistName(body && typeof body === "object" ? (body as { name?: unknown }).name : undefined);
  if (!normalized) return NextResponse.json({ error: "재생목록 이름을 입력하세요" }, { status: 400 });
  const playlist = await prisma.playlist.create({ data: { name: normalized, userId: user.id } });
  return NextResponse.json({ playlist: { id: playlist.id, name: playlist.name, count: 0 } }, { status: 201 });
}
