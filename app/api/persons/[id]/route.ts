import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin, notFound } from "@/lib/api-auth";
import { cleanName, matchKey } from "@/lib/media-db";
import { deletePersonImage } from "@/lib/media-files";
import { ensurePersonProfileSchema } from "@/lib/person-profile";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 인물 이름 변경. 다른 인물과 같은 이름으로 바꾸면 두 인물을 하나로 합친다 (관리자 전용) */
export async function PATCH(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 변경할 수 있습니다");
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id } });
  if (!person) return notFound("인물을 찾을 수 없습니다");

  const name = cleanName(String((await req.json()).name ?? ""));
  if (!name) return NextResponse.json({ error: "이름을 입력하세요" }, { status: 400 });

  const target = (await prisma.person.findMany({ where: { id: { not: id } } })).find(p => matchKey(p.name) === matchKey(name));
  if (target) {
    // 합칠 인물에 사진·소개가 없으면 이 인물의 것을 넘겨준다
    const keepImage = !target.profileImage && person.profileImage;
    await ensurePersonProfileSchema();
    const keepProfile = (await prisma.personProfile.count({ where: { personId: target.id } })) === 0;
    await prisma.$transaction([
      prisma.media.updateMany({ where: { personId: id }, data: { personId: target.id } }),
      ...(keepImage ? [prisma.person.update({ where: { id: target.id }, data: { profileImage: person.profileImage } })] : []),
      ...(keepProfile ? [prisma.personProfile.updateMany({ where: { personId: id }, data: { personId: target.id } })] : []),
      prisma.person.delete({ where: { id } }),
    ]);
    if (!keepImage) deletePersonImage(person.profileImage);
    return NextResponse.json({ merged: true, id: target.id, name: target.name });
  }
  await prisma.person.update({ where: { id }, data: { name } });
  return NextResponse.json({ merged: false, id, name });
}

/** 인물 삭제 — 영상은 남기고 인물 지정만 해제한다 (관리자 전용) */
export async function DELETE(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 삭제할 수 있습니다");
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { profileImage: true } });
  await prisma.$transaction([
    prisma.media.updateMany({ where: { personId: id }, data: { personId: null } }),
    prisma.person.deleteMany({ where: { id } }),
  ]);
  deletePersonImage(person?.profileImage);
  return NextResponse.json({ ok: true });
}
