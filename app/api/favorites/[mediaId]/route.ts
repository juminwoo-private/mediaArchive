import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/** 즐겨찾기 켜기/끄기 */
async function updateFavorite(params: Promise<{ mediaId: string }>, addOnly: boolean) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { mediaId } = await params;
  if (!await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(user) }, select: { id: true } })) return NextResponse.json({ error: "영상을 찾을 수 없습니다" }, { status: 404 });

  const key = { userId_mediaId: { userId: user.id, mediaId } };
  try {
    if (addOnly) {
      await prisma.favorite.upsert({ where: key, create: { userId: user.id, mediaId }, update: {} });
      return NextResponse.json({ favorite: true });
    }
    const existing = await prisma.favorite.findUnique({ where: key });
    if (existing) await prisma.favorite.delete({ where: key });
    else await prisma.favorite.create({ data: { userId: user.id, mediaId } });
    return NextResponse.json({ favorite: !existing });
  } catch {
    return NextResponse.json({ error: "영상을 찾을 수 없습니다" }, { status: 404 });
  }
}

export function POST(_req: Request, { params }: { params: Promise<{ mediaId: string }> }) {
  return updateFavorite(params, false);
}

export function PUT(_req: Request, { params }: { params: Promise<{ mediaId: string }> }) {
  return updateFavorite(params, true);
}
