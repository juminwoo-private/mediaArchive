import { NextResponse } from "next/server";
import fs from "node:fs";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { trashMediaWhere, visibleMediaWhere } from "@/lib/media-visibility";
import { mediaDeletionPaths } from "@/lib/media-files";
import { canonicalMediaPath, isAllowedMediaPath } from "@/lib/allowed-paths";

export const dynamic = "force-dynamic";
export async function GET() {
  const user = await getSessionUser(); if (!user) return unauthorized();
  const items = (await prisma.media.findMany({
    where: trashMediaWhere(user),
    select: { id: true, title: true, deletedAt: true, thumbnailPath: true, person: { select: { name: true } } },
    orderBy: { deletedAt: "desc" },
    take: 200,
  })).map(({ id, title, deletedAt, thumbnailPath, person }) => ({
    id, title, deletedAt, personName: person?.name ?? null,
    thumbnail: thumbnailPath ? `/api/stream?id=${encodeURIComponent(id)}&type=trash-thumb` : null,
  }));
  return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
}
async function act(req: Request, permanent: boolean) {
  const user = await getSessionUser(); if (!user) return unauthorized();
  const body = await req.json().catch(() => null);
  if (typeof body?.id !== "string") return NextResponse.json({ error: "영상을 선택하세요" }, { status: 400 });
  const media = await prisma.media.findFirst({ where: { id: body.id, deletedAt: { not: null }, AND: visibleMediaWhere(user, true) } });
  if (!media) return notFound(); if (!canEditMedia(user, media)) return forbidden();
  if (permanent) {
    if (body.confirm !== "PERMANENT_DELETE") return NextResponse.json({ error: "영구 삭제 확인이 필요합니다" }, { status: 400 });
    const targets = mediaDeletionPaths(media);
    for (const file of targets) if (!await isAllowedMediaPath(file, true)) return forbidden("허용 폴더 밖의 파일은 영구 삭제할 수 없습니다");
    const canonicalTargets = new Set(targets.map(file => canonicalMediaPath(file, true).toLowerCase()));
    const others = await prisma.media.findMany({ where: { id: { not: media.id } }, select: { filePath: true, thumbnailPath: true } });
    const shared = others.some(other => mediaDeletionPaths(other).some(file => canonicalTargets.has(canonicalMediaPath(file, true).toLowerCase())));
    if (shared) return NextResponse.json({ error: "다른 영상이 같은 파일을 사용 중입니다. 파일 경로를 먼저 확인하세요." }, { status: 409 });
    // 경로 검증이 끝난 항목만 영구 삭제한다. 기본 삭제는 이 경로를 호출하지 않는다.
    for (const file of targets) if (fs.existsSync(file)) fs.unlinkSync(file);
    await prisma.media.delete({ where: { id: media.id } });
  } else await prisma.media.update({ where: { id: media.id }, data: { deletedAt: null } });
  return NextResponse.json({ success: true });
}
export const POST = (req: Request) => act(req, false);
export const DELETE = (req: Request) => act(req, true);
