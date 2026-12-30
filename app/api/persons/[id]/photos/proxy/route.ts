import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { resizeThumbnail } from "@/lib/resize-thumbnail";
import { thumbnailWidth } from "@/lib/thumbnail-width";
import { canAccessPersonPhotos, PersonPhotoError, PHOTO_RESIZE_LIMITS } from "@/lib/person-photos";
import { fetchSafeExternalImage } from "@/lib/person-photo-sources";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 외부 검색/추출 후보 미리보기용 안전 이미지 프록시 (핫링크 403 우회 + SSRF 차단) */
export async function GET(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { id: true } });
  if (!person || !(await canAccessPersonPhotos(user, id))) {
    return notFound("인물을 찾을 수 없습니다");
  }

  const sp = new URL(req.url).searchParams;
  const rawUrl = sp.get("url");
  if (!rawUrl) return NextResponse.json({ error: "url 파라미터가 필요합니다." }, { status: 400 });
  const referer = sp.get("referer");
  const width = thumbnailWidth(sp.get("width"));

  try {
    const fetched = await fetchSafeExternalImage(rawUrl, { referer });
    const resized = width && fetched.contentType !== "image/gif"
      ? await resizeThumbnail(fetched.bytes, width, false, PHOTO_RESIZE_LIMITS)
      : null;
    return new NextResponse(new Uint8Array(resized ?? fetched.bytes), {
      headers: {
        "Content-Type": resized ? "image/webp" : fetched.contentType,
        "Cache-Control": "private, max-age=1800",
        Vary: "Cookie",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof PersonPhotoError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return new NextResponse("Bad Gateway", { status: 502 });
  }
}
