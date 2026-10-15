import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import {
  DEFAULT_MARKER_LABEL, MARKER_LABEL_MAX, MARKER_MAX_SEC, MARKER_MIN_SEC, MAX_MARKERS_PER_MEDIA, ensureMarkerSchema,
} from "@/lib/media-markers";

export const dynamic = "force-dynamic";

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

/** 구간 추가 (영상 등록자·관리자). body: { label, startSec, endSec } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!canEditMedia(user, media)) return forbidden("등록자와 관리자만 구간을 추가할 수 있습니다");

  const body = await req.json().catch(() => null);
  const startSec = Number(body?.startSec);
  const endSec = Number(body?.endSec);
  const label = String(body?.label ?? "").trim().slice(0, MARKER_LABEL_MAX) || DEFAULT_MARKER_LABEL;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0) return badRequest("구간 시간을 확인해 주세요");
  const length = endSec - startSec;
  if (length < MARKER_MIN_SEC) return badRequest("끝 지점은 시작보다 1초 이상 뒤여야 합니다");
  if (length > MARKER_MAX_SEC) return badRequest(`구간은 ${MARKER_MAX_SEC / 60}분까지 저장할 수 있습니다`);
  if (media.durationSec && endSec > media.durationSec + 1) return badRequest("영상 길이를 넘었습니다");

  await ensureMarkerSchema();
  if (await prisma.mediaMarker.count({ where: { mediaId: id, kind: "segment" } }) >= MAX_MARKERS_PER_MEDIA) {
    return badRequest(`구간은 영상마다 ${MAX_MARKERS_PER_MEDIA}개까지 저장할 수 있습니다`);
  }
  const marker = await prisma.mediaMarker.create({
    data: { mediaId: id, label, startSec, endSec },
    select: { id: true, label: true, startSec: true, endSec: true },
  });
  return NextResponse.json({ marker });
}
