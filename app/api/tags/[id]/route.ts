import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin, notFound } from "@/lib/api-auth";
import { cleanName, matchKey } from "@/lib/media-db";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 태그 이름 변경. 다른 태그와 같은 이름으로 바꾸면 두 태그를 하나로 합친다 (관리자 전용) */
export async function PATCH(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 변경할 수 있습니다");
  const { id } = await params;
  const tag = await prisma.tag.findUnique({ where: { id }, include: { medias: { select: { mediaId: true } } } });
  if (!tag) return notFound("태그를 찾을 수 없습니다");

  const body = await req.json().catch(() => null);
  const name = cleanName(typeof body?.name === "string" ? body.name : "");
  if (!name) return NextResponse.json({ error: "이름을 입력하세요" }, { status: 400 });

  const target = (await prisma.tag.findMany({ where: { id: { not: id } } })).find(t => matchKey(t.name) === matchKey(name));
  if (target) {
    const already = new Set(
      (await prisma.mediaTag.findMany({ where: { tagId: target.id }, select: { mediaId: true } })).map(m => m.mediaId)
    );
    await prisma.$transaction([
      prisma.mediaTag.createMany({
        data: tag.medias.filter(m => !already.has(m.mediaId)).map(m => ({ mediaId: m.mediaId, tagId: target.id })),
      }),
      prisma.tag.delete({ where: { id } }), // MediaTag는 Cascade로 함께 삭제
    ]);
    return NextResponse.json({ merged: true, id: target.id, name: target.name });
  }
  await prisma.tag.update({ where: { id }, data: { name } });
  return NextResponse.json({ merged: false, id, name });
}

/** 태그 삭제 — 영상에서 이 태그만 떼어낸다 (관리자 전용) */
export async function DELETE(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 삭제할 수 있습니다");
  const { id } = await params;
  await prisma.tag.deleteMany({ where: { id } });
  return NextResponse.json({ ok: true });
}
