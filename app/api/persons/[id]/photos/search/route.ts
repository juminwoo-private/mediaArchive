import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { canAccessPersonPhotos, listSavedSourceUrls, PersonPhotoError } from "@/lib/person-photos";
import { searchNaverImages } from "@/lib/person-photo-sources";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!person || !(await canAccessPersonPhotos(user, id))) {
    return notFound("인물을 찾을 수 없습니다");
  }

  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? person.name).trim().slice(0, 120);
  const start = Number(sp.get("start") ?? "1") || 1;
  const sort = sp.get("sort") === "date" ? "date" : "sim";
  const filter = sp.get("filter") === "all" ? "all" : "large";

  try {
    const [result, savedUrls] = await Promise.all([
      searchNaverImages(q, { start, display: 30, sort, filter }),
      listSavedSourceUrls(id),
    ]);
    return NextResponse.json({
      ...result,
      query: q,
      items: result.items.map(item => ({
        ...item,
        alreadySaved: savedUrls.has(item.imageUrl),
      })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof PersonPhotoError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/persons/[id]/photos/search GET]", error);
    return NextResponse.json({ error: "웹 이미지 검색 중 오류가 발생했습니다." }, { status: 500 });
  }
}
