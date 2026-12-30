import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import {
  canAccessPersonPhotos,
  listVisiblePersonPhotos,
  PersonPhotoError,
  savePersonPhotoBuffer,
} from "@/lib/person-photos";
import { fetchSafeExternalImage } from "@/lib/person-photo-sources";
import { normalizePhotoCategory, type PersonPhotoItem } from "@/lib/person-photo-shared";
import { validateExternalMediaUrl } from "@/lib/url-safety";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const MAX_BATCH_UPLOAD = 20;

export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  const [user, person] = await Promise.all([
    getSessionUser(),
    prisma.person.findUnique({ where: { id }, select: { id: true } }),
  ]);
  const photos = person && await listVisiblePersonPhotos(user, id);
  if (!photos) return notFound("인물을 찾을 수 없습니다");
  return NextResponse.json({ photos }, { headers: { "Cache-Control": "private, no-store" } });
}

interface UrlPhotoPayload {
  imageUrl?: unknown;
  sourcePageUrl?: unknown;
  referer?: unknown;
  category?: unknown;
  caption?: unknown;
  takenAt?: unknown;
}

export async function POST(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { id: true } });
  if (!person || !(await canAccessPersonPhotos(user, id))) {
    return notFound("인물을 찾을 수 없습니다");
  }

  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();

  // 1) 기기에서 다중 파일 업로드 (multipart/form-data)
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "파일 업로드 형식을 확인할 수 없습니다." }, { status: 400 });
    const rawFiles = [...form.getAll("files"), ...form.getAll("file")].filter((v): v is File => v instanceof File);
    if (!rawFiles.length) return NextResponse.json({ error: "올릴 사진 파일을 선택해 주세요." }, { status: 400 });
    if (rawFiles.length > MAX_BATCH_UPLOAD) {
      return NextResponse.json({ error: `한 번에 최대 ${MAX_BATCH_UPLOAD}장까지 올릴 수 있습니다.` }, { status: 400 });
    }
    const category = normalizePhotoCategory(form.get("category"));
    const caption = typeof form.get("caption") === "string" ? String(form.get("caption")) : "";
    const takenAt = typeof form.get("takenAt") === "string" ? String(form.get("takenAt")) : null;

    const saved: PersonPhotoItem[] = [];
    let duplicateCount = 0;
    const errors: string[] = [];
    const failedIndexes: number[] = [];

    for (const [index, file] of rawFiles.entries()) {
      try {
        const bytes = Buffer.from(await file.arrayBuffer());
        const res = await savePersonPhotoBuffer({
          personId: id,
          userId: user.id,
          bytes,
          category,
          caption: caption || file.name.replace(/\.[^.]+$/, ""),
          takenAt,
        });
        if (res.duplicate) duplicateCount++;
        else saved.push(res.photo);
      } catch (error) {
        errors.push(error instanceof PersonPhotoError ? error.message : "사진 저장에 실패했습니다.");
        failedIndexes.push(index);
      }
    }

    if (!saved.length && duplicateCount === 0 && errors.length) {
      return NextResponse.json({ error: errors[0], errors, failedIndexes }, { status: 400 });
    }
    return NextResponse.json({ photos: saved, duplicateCount, errors, failedIndexes }, { status: 201 });
  }

  // 2) 외부 URL에서 단건 또는 일괄 저장 (application/json)
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "올바른 요청 형식이 아닙니다." }, { status: 400 });
  }

  const rawItems: UrlPhotoPayload[] = Array.isArray((body as { items?: unknown }).items)
    ? ((body as { items: unknown[] }).items.filter((v): v is UrlPhotoPayload => Boolean(v && typeof v === "object")))
    : [body as UrlPhotoPayload];

  if (!rawItems.length) {
    return NextResponse.json({ error: "저장할 사진 주소가 없습니다." }, { status: 400 });
  }
  if (rawItems.length > MAX_BATCH_UPLOAD) {
    return NextResponse.json({ error: `한 번에 최대 ${MAX_BATCH_UPLOAD}장까지 저장할 수 있습니다.` }, { status: 400 });
  }

  const saved: PersonPhotoItem[] = [];
  const duplicates: PersonPhotoItem[] = [];
  const errors: string[] = [];
  const failedIndexes: number[] = [];

  for (const [index, item] of rawItems.entries()) {
    if (typeof item.imageUrl !== "string" || !item.imageUrl.trim()) {
      errors.push("유효한 이미지 URL이 아닙니다.");
      failedIndexes.push(index);
      continue;
    }
    const pageCheck = typeof item.sourcePageUrl === "string" && item.sourcePageUrl.trim()
      ? validateExternalMediaUrl(item.sourcePageUrl)
      : null;
    const referer = typeof item.referer === "string" && item.referer.trim()
      ? item.referer
      : pageCheck?.ok ? pageCheck.url : null;

    try {
      const fetched = await fetchSafeExternalImage(item.imageUrl, { referer });
      const res = await savePersonPhotoBuffer({
        personId: id,
        userId: user.id,
        bytes: fetched.bytes,
        category: normalizePhotoCategory(item.category),
        caption: typeof item.caption === "string" ? item.caption : "",
        takenAt: typeof item.takenAt === "string" ? item.takenAt : null,
        sourceUrl: fetched.finalUrl,
        sourcePageUrl: pageCheck?.ok ? pageCheck.url : null,
      });
      if (res.duplicate) duplicates.push(res.photo);
      else saved.push(res.photo);
    } catch (error) {
      errors.push(error instanceof PersonPhotoError ? error.message : "외부 사진을 저장하지 못했습니다.");
      failedIndexes.push(index);
    }
  }

  if (!saved.length && !duplicates.length && errors.length) {
    return NextResponse.json({ error: errors[0], errors, failedIndexes }, { status: 400 });
  }
  return NextResponse.json(
    {
      photo: saved[0] ?? duplicates[0] ?? null,
      photos: saved,
      duplicate: saved.length === 0 && duplicates.length > 0,
      duplicateCount: duplicates.length,
      errors,
      failedIndexes,
    },
    { status: saved.length > 0 ? 201 : 200 },
  );
}
