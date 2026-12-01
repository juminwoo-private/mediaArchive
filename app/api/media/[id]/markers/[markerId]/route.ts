import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { ensureMarkerSchema, markChaptersManuallyEdited } from "@/lib/media-markers";

export const dynamic = "force-dynamic";

/** 구간·챕터 삭제 (영상 등록자·관리자) */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; markerId: string }> }) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id, markerId } = await params;
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!canEditMedia(user, media)) return forbidden("등록자와 관리자만 구간을 지울 수 있습니다");
  await ensureMarkerSchema();
  const target = await prisma.mediaMarker.findFirst({
    where: { id: markerId, mediaId: id },
    select: { kind: true },
  });
  if (target?.kind === "chapter") {
    markChaptersManuallyEdited(id);
  }
  await prisma.mediaMarker.deleteMany({ where: { id: markerId, mediaId: id } });
  return NextResponse.json({ ok: true });
}
