import fs from "node:fs";
import sharp from "sharp";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin, notFound } from "@/lib/api-auth";
import { deletePersonImage, MAX_PERSON_IMAGE_BYTES, PERSON_IMAGE_FORMATS, resolveMediaPath, writePersonImage } from "@/lib/media-files";
import { getPersonPhotoRow, isWithinPersonPhotoRoot, MAX_PHOTO_PIXELS } from "@/lib/person-photos";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; photoId: string }> };

/** 저장된 인물 사진을 대표 프로필 사진으로 설정한다 (관리자 전용) */
export async function POST(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!isAdmin(user)) return forbidden("관리자만 대표 프로필 사진을 바꿀 수 있습니다");
  const { id, photoId } = await params;
  const [person, row] = await Promise.all([
    prisma.person.findUnique({ where: { id }, select: { id: true, profileImage: true } }),
    getPersonPhotoRow(id, photoId),
  ]);
  if (!person || !row) return notFound("사진을 찾을 수 없습니다");

  const fullPath = resolveMediaPath(row.filePath);
  if (!isWithinPersonPhotoRoot(fullPath) || !fs.existsSync(fullPath)) {
    return notFound("사진 파일을 찾을 수 없습니다");
  }

  let bytes: Buffer = await fs.promises.readFile(fullPath);
  const compatible = PERSON_IMAGE_FORMATS.some(f => f.test(bytes));
  if (!compatible || bytes.length > MAX_PERSON_IMAGE_BYTES) {
    bytes = await sharp(bytes, { limitInputPixels: MAX_PHOTO_PIXELS })
      .autoOrient()
      .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer();
  }
  const profileImage = writePersonImage(id, bytes);
  if (!profileImage) {
    return NextResponse.json({ error: "프로필 사진으로 변환하지 못했습니다." }, { status: 400 });
  }
  await prisma.person.update({ where: { id }, data: { profileImage } });
  deletePersonImage(person.profileImage);
  return NextResponse.json({ profileImage });
}
