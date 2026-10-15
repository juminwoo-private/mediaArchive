import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { normalizePlaylistName } from "@/lib/playlists";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/** 내 재생목록. ?mediaId=… 를 주면 그 영상이 들어 있는지(contains)도 함께 알려준다 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const mediaId = new URL(req.url).searchParams.get("mediaId");

  const playlists = await prisma.playlist.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: { select: { items: { where: { media: visibleMediaWhere(user) } } } },
      items: mediaId ? { where: { mediaId, media: visibleMediaWhere(user) }, select: { mediaId: true } } : false,
    },
  });
  return NextResponse.json({
    playlists: playlists.map(p => ({
      id: p.id,
      name: p.name,
      count: p._count.items,
      updatedAt: p.updatedAt,
      contains: mediaId ? p.items.length > 0 : undefined,
    })),
  });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { name } = await req.json();
  const normalized = normalizePlaylistName(name);
  if (!normalized) return NextResponse.json({ error: "재생목록 이름을 입력하세요" }, { status: 400 });
  const playlist = await prisma.playlist.create({ data: { name: normalized, userId: user.id } });
  return NextResponse.json({ playlist: { id: playlist.id, name: playlist.name, count: 0 } }, { status: 201 });
}
