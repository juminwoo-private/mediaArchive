import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin, notFound } from "@/lib/api-auth";
import { cleanName, matchKey } from "@/lib/media-db";
import { deletePersonImage } from "@/lib/media-files";
import { ensurePersonProfileSchema } from "@/lib/person-profile";
import { collectPersonPhotoPaths, deletePersonPhotoFiles, mergePersonPhotosInTx } from "@/lib/person-photos";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 인물 이름 변경. 다른 인물과 같은 이름으로 바꾸면 두 인물을 하나로 합친다 (관리자 전용) */
export async function PATCH(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 변경할 수 있습니다");
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id } });
  if (!person) return notFound("인물을 찾을 수 없습니다");

  const body = await req.json().catch(() => null);
  const name = cleanName(typeof body?.name === "string" ? body.name : "");
  if (!name) return NextResponse.json({ error: "이름을 입력하세요" }, { status: 400 });

  const target = (await prisma.person.findMany({ where: { id: { not: id } } })).find(p => matchKey(p.name) === matchKey(name));
  if (target) {
    // 합칠 인물에 사진·소개·팔로우·자동 수집 규칙이 없으면 이 인물의 것을 넘겨준다
    const keepImage = !target.profileImage && person.profileImage;
    await ensurePersonProfileSchema();
    let duplicatePhotoFiles: string[] = [];
    await prisma.$transaction(async tx => {
      await tx.media.updateMany({ where: { personId: id }, data: { personId: target.id } });
      if (keepImage) {
        await tx.person.update({ where: { id: target.id }, data: { profileImage: person.profileImage } });
      }
      if ((await tx.personProfile.count({ where: { personId: target.id } })) === 0) {
        await tx.personProfile.updateMany({ where: { personId: id }, data: { personId: target.id } });
      }
      duplicatePhotoFiles = await mergePersonPhotosInTx(tx, id, target.id);
      // 팔로우 이관 (이미 대상 인물을 팔로우 중인 사용자는 중복 제외)
      const [sourceFollows, targetFollows] = await Promise.all([
        tx.artistFollow.findMany({ where: { personId: id }, select: { userId: true } }),
        tx.artistFollow.findMany({ where: { personId: target.id }, select: { userId: true } }),
      ]);
      const alreadyFollowing = new Set(targetFollows.map(f => f.userId));
      const newFollows = sourceFollows
        .filter(f => !alreadyFollowing.has(f.userId))
        .map(f => ({ userId: f.userId, personId: target.id }));
      if (newFollows.length > 0) {
        await tx.artistFollow.createMany({ data: newFollows });
      }
      // 대상 인물에 자동 수집 규칙이 없을 때만 규칙·후보·리포트를 안전하게 이관 (테이블이 없는 예전 DB는 건너뜀)
      const ruleTables = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type='table' AND name = 'PersonCollectionRule'`;
      if (ruleTables.length > 0) {
        const targetRules = await tx.$queryRaw<{ personId: string }[]>`SELECT "personId" FROM "PersonCollectionRule" WHERE "personId" = ${target.id} LIMIT 1`;
        if (targetRules.length === 0) {
          await tx.$executeRaw`UPDATE "PersonCollectionRule" SET "personId" = ${target.id} WHERE "personId" = ${id}`;
        }
      }
      await tx.person.delete({ where: { id } });
    });
    if (!keepImage) deletePersonImage(person.profileImage);
    deletePersonPhotoFiles(duplicatePhotoFiles);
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
  const photoPaths = await collectPersonPhotoPaths(id);
  await prisma.$transaction([
    prisma.media.updateMany({ where: { personId: id }, data: { personId: null } }),
    prisma.person.deleteMany({ where: { id } }),
  ]);
  deletePersonImage(person?.profileImage);
  deletePersonPhotoFiles(photoPaths);
  return NextResponse.json({ ok: true });
}
