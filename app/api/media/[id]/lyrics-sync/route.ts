import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { MAX_LYRICS_LENGTH } from "@/lib/lyrics";
import { cancelLyricsSync, estimateLyricsSync, lyricsSyncInfo, requestLyricsSync } from "@/lib/lyrics-sync";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
async function access(id: string) {
  const user = await getSessionUser();
  if (!user) return { error: unauthorized() };
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media || media.type !== "VIDEO") return { error: notFound("영상을 찾을 수 없습니다") };
  if (!canEditMedia(user, media)) return { error: forbidden("등록자와 관리자만 가사 자동 싱크를 사용할 수 있습니다") };
  return { media, user };
}
const response = (data: unknown) => NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
export async function GET(_req: Request, { params }: Context) {
  const { id } = await params, found = await access(id);
  if (found.error) return found.error;
  return response(lyricsSyncInfo(id, found.user!.id, found.media!.lyrics));
}
export async function POST(req: Request, { params }: Context) {
  const { id } = await params, found = await access(id);
  if (found.error) return found.error;
  try {
    const body = await req.json();
    if (typeof body?.lyrics !== "string" || body.lyrics.length > MAX_LYRICS_LENGTH) throw new Error("분석할 원문 가사를 확인해 주세요.");
    if (body.retryOnly !== undefined && typeof body.retryOnly !== "boolean") throw new Error("재분석 옵션을 확인해 주세요.");
    if (body.precision !== undefined && typeof body.precision !== "boolean") throw new Error("정밀 정렬 옵션을 확인해 주세요.");
    if (body.fillEstimates !== undefined && typeof body.fillEstimates !== "boolean") throw new Error("추정 시간 옵션을 확인해 주세요.");
    if (body.estimateOnly !== undefined && typeof body.estimateOnly !== "boolean") throw new Error("추정 시간 옵션을 확인해 주세요.");
    if (body.estimateOnly === true) return response(estimateLyricsSync(found.media!, found.user!.id, body.lyrics));
    return response(requestLyricsSync(found.media!, found.user!.id, body.lyrics, body.retryOnly === true, body.precision === true, body.fillEstimates === true));
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "자동 싱크를 시작하지 못했습니다" }, { status: 400 }); }
}
export async function DELETE(_req: Request, { params }: Context) {
  const { id } = await params, found = await access(id);
  if (found.error) return found.error;
  cancelLyricsSync(id, found.user!.id);
  return response(lyricsSyncInfo(id, found.user!.id));
}
