import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { requestAudioOnly, requestLowQuality } from "@/lib/media-transcode";
import { inspectAllowedMediaPath } from "@/lib/allowed-paths";
import { playbackFileState } from "@/lib/playback-file";

export const dynamic = "force-dynamic";

/** 사본이 없으면 만들기 시작 (?height=480이면 480p, ?audio=1이면 음성만 듣기 소리 파일, 기본 720p) → { status: ready | pending | unavailable, temporary?, missing? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) }, select: { id: true, filePath: true } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!media.filePath) return NextResponse.json({ status: "unavailable" });
  const check = await inspectAllowedMediaPath();
  const file = await check(media.filePath);
  // temporary: NAS가 잠깐 응답하지 않은 것이라 다시 물어보면 된다 (lib/audio-copy-request.ts)
  // missing: 영상 파일이 없어 재생 순서에서 건너뛴다
  if (file.kind === "missing") return NextResponse.json({ status: "unavailable", missing: true });
  if (file.kind !== "available") return NextResponse.json({ status: "unavailable", ...(file.temporary && { temporary: true }) });
  const query = new URL(req.url).searchParams;
  if (query.get("audio") === "1") {
    const status = await requestAudioOnly(media);
    if (status === "busy") return NextResponse.json({ status: "unavailable", temporary: true });
    const missing = status === "unavailable" && await playbackFileState(media.filePath) === "missing";
    return NextResponse.json({ status, ...(missing && { missing }) });
  }
  const status = await requestLowQuality(media, false, query.get("height") === "480" ? 480 : 720);
  if (status === "busy") return NextResponse.json({ status: "unavailable", temporary: true });
  return NextResponse.json({ status });
}
