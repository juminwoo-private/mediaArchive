import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { toQueueWindowItem } from "@/lib/play-queue";
import { normalizePlaylistName } from "@/lib/playlists";
import { sanitizeQueueIds } from "@/lib/instant-queue";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const body = await request.json().catch(() => null);
  const ids = sanitizeQueueIds(body?.ids);
  const rows = await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { id: { in: ids }, type: "VIDEO" }] },
    select: { id: true, title: true, thumbnailPath: true, sourceUrl: true, filePath: true },
  });
  const byId = new Map(rows.map(row => [row.id, row]));
  const items = ids.flatMap(id => {
    const row = byId.get(id);
    return row ? [toQueueWindowItem(row)] : [];
  });

  if (!Object.hasOwn(body ?? {}, "name")) {
    return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const name = normalizePlaylistName(body.name);
  if (!name || !items.length) {
    return NextResponse.json({ error: "재생목록 이름과 저장할 영상이 필요합니다" }, { status: 400 });
  }
  const playlist = await prisma.playlist.create({
    data: {
      name,
      userId: user.id,
      items: { create: items.map(({ id: mediaId }, position) => ({ mediaId, position })) },
    },
    select: { id: true, name: true },
  });
  return NextResponse.json({ playlist }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
}
