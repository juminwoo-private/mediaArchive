import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { autoSubtitleInfo, cancelAutoSubtitles, loadAutoSubtitleState, requestAutoSubtitles } from "@/lib/auto-subtitles";
import { isSubtitleSourceLanguage } from "@/lib/subtitle-languages";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

async function findMedia(id: string, edit: boolean) {
  const user = await getSessionUser();
  if (edit && !user) return { error: unauthorized() };
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) return { error: notFound("영상을 찾을 수 없습니다") };
  // 그래픽카드·Gemini 한도를 쓰므로 만들기·멈춤은 등록자와 관리자만
  if (edit && !canEditMedia(user, media)) return { error: forbidden("등록자와 관리자만 번역 자막을 만들 수 있습니다") };
  return { media };
}

/** 상태와 새로 번역된 줄 (?after=마지막으로 받은 seq) */
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const found = await findMedia(id, false);
  if (found.error) return found.error;
  const after = Number(new URL(req.url).searchParams.get("after") ?? 0);
  return NextResponse.json(autoSubtitleInfo(found.media, Number.isFinite(after) ? after : 0, await loadAutoSubtitleState(found.media)), { headers: { "Cache-Control": "private, no-store" } });
}

/** 만들기 시작 (또는 이어서). body: { startSec } = 지금 보는 위치 */
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const found = await findMedia(id, true);
  if (found.error) return found.error;
  const body = await req.json().catch(() => null);
  const startSec = typeof body?.startSec === "number" && Number.isFinite(body.startSec) && body.startSec >= 0 ? body.startSec : 0;
  try {
    if (body?.cueIds !== undefined && (!Array.isArray(body.cueIds) || !body.cueIds.every((id: unknown) => typeof id === "number"))) return NextResponse.json({ error: "자막 선택을 확인하세요" }, { status: 400 });
    if (body?.sourceLanguage !== undefined && !isSubtitleSourceLanguage(body.sourceLanguage)) return NextResponse.json({ error: "원문 언어를 확인하세요" }, { status: 400 });
    return NextResponse.json({ status: requestAutoSubtitles(found.media, startSec, body?.cueIds, body?.sourceLanguage) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "번역 자막을 만들 수 없습니다" }, { status: 400 });
  }
}

/** 멈춤 */
export async function DELETE(_req: Request, { params }: Context) {
  const { id } = await params;
  const found = await findMedia(id, true);
  if (found.error) return found.error;
  return NextResponse.json({ stopped: cancelAutoSubtitles(id) });
}
