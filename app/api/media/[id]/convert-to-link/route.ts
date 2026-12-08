import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { convertMediaToLinks } from "@/lib/convert-to-link";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/**
 * 로컬에 저장된 영상 파일과 파생 파일(720p 사본·미리보기·자동 자막)만 삭제하고
 * 댓글·즐겨찾기·마커·챕터·가사·재생목록·조회수를 유지한 채 링크 재생 모드로 전환한다.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const { id } = await params;

    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
    if (!media) return notFound();
    if (!canEditMedia(user, media)) return forbidden();

    const body = await req.json().catch(() => null);
    if (body?.confirm !== "CONVERT_TO_LINK") {
      return NextResponse.json({ error: "링크 전환 확인이 필요합니다." }, { status: 400 });
    }

    const [result] = await convertMediaToLinks([media]);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, freedBytes: result.freedBytes, remainingFiles: result.remainingFiles, media: result.media });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
