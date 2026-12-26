import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { resizeThumbnail } from "@/lib/resize-thumbnail";
import { thumbnailWidth } from "@/lib/thumbnail-width";
import { MAX_PERSON_IMAGE_BYTES, PERSON_IMAGE_FORMATS, PUBLIC_MEDIA_DIR, deletePersonImage, resolveMediaPath, writePersonImage } from "@/lib/media-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function isWithinDir(filePath: string, baseDir: string): boolean {
  const rel = path.relative(path.resolve(baseDir), path.resolve(filePath));
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** 프로필 사진. 주소에 경로 해시(v=)가 붙어 사진을 바꾸면 주소도 바뀌므로 오래 캐시한다. width를 주면 줄여 보낸다 */
export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const [user, person] = await Promise.all([
    getSessionUser(),
    prisma.person.findUnique({ where: { id }, select: { profileImage: true } }),
  ]);
  const fullPath = person?.profileImage ? resolveMediaPath(person.profileImage) : "";
  const personImageDir = path.join(PUBLIC_MEDIA_DIR, "persons");
  if (!fullPath || !isWithinDir(fullPath, personImageDir) || !fs.existsSync(fullPath)) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (!(isAdmin(user) && user?.secretMode !== false)) {
    const visibleCount = await prisma.media.count({ where: { personId: id, AND: visibleMediaWhere(user) } });
    if (visibleCount === 0) {
      const totalCount = await prisma.media.count({ where: { personId: id } });
      if (totalCount > 0) return new NextResponse("Not found", { status: 404 });
    }
  }
  const stat = await fs.promises.stat(fullPath);
  const query = new URL(req.url).searchParams;
  const width = thumbnailWidth(query.get("width"));
  const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}${width ? `-w${width}` : ""}"`;
  const hasVersion = query.has("v");
  const cacheHeaders: Record<string, string> = {
    "Cache-Control": hasVersion ? "private, max-age=604800, immutable" : "private, max-age=3600",
    ETag: etag,
    Vary: "Cookie",
    "X-Content-Type-Options": "nosniff",
  };
  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: cacheHeaders });
  }
  const format = PERSON_IMAGE_FORMATS.find(f => f.ext === path.extname(fullPath).toLowerCase());
  const data = await fs.promises.readFile(fullPath);
  const resized = width ? await resizeThumbnail(data, width) : null;
  return new NextResponse(new Uint8Array(resized ?? data), {
    headers: { "Content-Type": resized ? "image/webp" : format?.type ?? "application/octet-stream", ...cacheHeaders },
  });
}

/** 프로필 사진 올리기 (관리자). form-data "image": JPG·PNG·WebP, 5MB 이하 */
export async function POST(req: Request, { params }: Params) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 사진을 바꿀 수 있습니다");
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { profileImage: true } });
  if (!person) return notFound("인물을 찾을 수 없습니다");

  const file = (await req.formData().catch(() => null))?.get("image");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "사진 파일을 골라 주세요" }, { status: 400 });
  if (file.size > MAX_PERSON_IMAGE_BYTES) return NextResponse.json({ error: "사진은 5MB까지 올릴 수 있습니다" }, { status: 400 });
  const profileImage = writePersonImage(id, Buffer.from(await file.arrayBuffer()));
  if (!profileImage) return NextResponse.json({ error: "JPG·PNG·WebP 사진만 올릴 수 있습니다" }, { status: 400 });

  await prisma.person.update({ where: { id }, data: { profileImage } });
  deletePersonImage(person.profileImage);
  return NextResponse.json({ profileImage });
}

/** 프로필 사진 지우기 (관리자) */
export async function DELETE(_req: Request, { params }: Params) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 사진을 지울 수 있습니다");
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { profileImage: true } });
  if (!person) return notFound("인물을 찾을 수 없습니다");
  await prisma.person.update({ where: { id }, data: { profileImage: null } });
  deletePersonImage(person.profileImage);
  return NextResponse.json({ ok: true });
}
