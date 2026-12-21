import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, getSessionUser, unauthorized, notFound, forbidden } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { invalidateHide, rememberChange } from "@/lib/action-undo";
import { refreshInfoFiles } from "@/lib/media-info-file";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const { id } = await params;
    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
    if (!media) return notFound("영상을 찾을 수 없습니다");
    if (!canEditMedia(user, media)) return forbidden("등록자와 관리자만 숨기기 설정을 변경할 수 있습니다");
    const body = await req.json().catch(() => null);
    if (typeof body?.isHidden !== "boolean") return NextResponse.json({ error: "숨기기 설정을 확인해 주세요" }, { status: 400 });
    await prisma.media.update({ where: { id }, data: { isHidden: body.isHidden } });
    invalidateHide(id);
    refreshInfoFiles([id]);
    const undo = body.isHidden && !media.isHidden ? rememberChange(user.id, { kind: "hide", mediaId: id }) : undefined;
    return NextResponse.json({ isHidden: body.isHidden, undo }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "숨기기 설정을 저장하지 못했습니다. 서버를 다시 시작한 뒤 시도해 주세요." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
