import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { resolveMediaPath } from "@/lib/media-files";
import { resizeThumbnail } from "@/lib/resize-thumbnail";
import { thumbnailWidth } from "@/lib/thumbnail-width";
import {
  canAccessPersonPhotos,
  canEditPersonPhoto,
  deletePersonPhoto,
  getPersonPhotoRow,
  isWithinPersonPhotoRoot,
  PERSON_PHOTO_FORMATS,
  PHOTO_RESIZE_LIMITS,
  updatePersonPhoto,
} from "@/lib/person-photos";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; photoId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id, photoId } = await params;
  const [user, person, row] = await Promise.all([
    getSessionUser(),
    prisma.person.findUnique({ where: { id }, select: { id: true, name: true } }),
    getPersonPhotoRow(id, photoId),
  ]);
  if (!person || !row || !(await canAccessPersonPhotos(user, id))) {
    return new NextResponse("Not found", { status: 404 });
  }
  const fullPath = resolveMediaPath(row.filePath);
  if (!isWithinPersonPhotoRoot(fullPath) || !fs.existsSync(fullPath)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const stat = await fs.promises.stat(fullPath);
  const query = new URL(req.url).searchParams;
  const download = query.get("download") === "1";
  const width = download ? null : thumbnailWidth(query.get("width"));
  const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}${width ? `-w${width}` : ""}"`;
  const headers: Record<string, string> = {
    "Cache-Control": download ? "private, no-store" : "private, max-age=604800, immutable",
    ETag: etag,
    Vary: "Cookie",
    "X-Content-Type-Options": "nosniff",
  };
  if (!download && req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers });
  }

  const ext = path.extname(fullPath).toLowerCase();
  const format = PERSON_PHOTO_FORMATS.find(f => f.ext === ext);
  const data = await fs.promises.readFile(fullPath);
  const resized = width && ext !== ".gif" ? await resizeThumbnail(data, width, false, PHOTO_RESIZE_LIMITS) : null;
  if (download) {
    const safeBase = (row.caption || person.name || "photo").replace(/[\\/:*?"<>|\r\n]/g, "_").slice(0, 80);
    const filename = `${safeBase}${ext || ".jpg"}`;
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  return new NextResponse(new Uint8Array(resized ?? data), {
    headers: {
      "Content-Type": resized ? "image/webp" : format?.type ?? "application/octet-stream",
      ...headers,
    },
  });
}

export async function PATCH(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id, photoId } = await params;
  const row = await getPersonPhotoRow(id, photoId);
  if (!row || !(await canAccessPersonPhotos(user, id))) return notFound("사진을 찾을 수 없습니다");
  if (!canEditPersonPhoto(user, row)) return forbidden("본인이 올린 사진만 수정할 수 있습니다");

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "올바른 요청 형식이 아닙니다." }, { status: 400 });
  }
  const updated = await updatePersonPhoto(id, photoId, body as Record<string, unknown>);
  if (!updated) return notFound("사진을 찾을 수 없습니다");
  return NextResponse.json({ photo: updated });
}

export async function DELETE(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id, photoId } = await params;
  const row = await getPersonPhotoRow(id, photoId);
  if (!row || !(await canAccessPersonPhotos(user, id))) return notFound("사진을 찾을 수 없습니다");
  if (!canEditPersonPhoto(user, row)) return forbidden("본인이 올린 사진만 삭제할 수 있습니다");

  const deleted = await deletePersonPhoto(id, photoId);
  if (!deleted) return notFound("사진을 찾을 수 없습니다");
  return NextResponse.json({ ok: true });
}
