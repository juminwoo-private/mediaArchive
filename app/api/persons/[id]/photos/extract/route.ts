import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { canAccessPersonPhotos, listSavedSourceUrls, PersonPhotoError } from "@/lib/person-photos";
import { extractImagesFromUrl } from "@/lib/person-photo-sources";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { id: true } });
  if (!person || !(await canAccessPersonPhotos(user, id))) {
    return notFound("인물을 찾을 수 없습니다");
  }

  const body = await req.json().catch(() => null);
  const rawUrl = body && typeof body === "object" ? (body as { url?: unknown }).url : undefined;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return NextResponse.json({ error: "이미지 또는 웹페이지 주소를 입력하세요." }, { status: 400 });
  }

  try {
    const [extracted, savedUrls] = await Promise.all([
      extractImagesFromUrl(rawUrl),
      listSavedSourceUrls(id),
    ]);
    return NextResponse.json({
      ...extracted,
      items: extracted.items.map(item => ({
        ...item,
        alreadySaved: savedUrls.has(item.imageUrl),
      })),
    });
  } catch (error) {
    if (error instanceof PersonPhotoError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/persons/[id]/photos/extract POST]", error);
    return NextResponse.json({ error: "링크에서 사진을 불러오지 못했습니다." }, { status: 500 });
  }
}
