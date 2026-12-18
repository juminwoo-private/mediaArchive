import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { autoSubtitleInfo, editTranscript, loadAutoSubtitleState } from "@/lib/auto-subtitles";
type Context = { params: Promise<{ id: string }> };
export async function GET(_req: Request, { params }: Context) {
  const user = await getSessionUser();
  const media = await prisma.media.findFirst({ where: { id: (await params).id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound();
  const state = await loadAutoSubtitleState(media);
  return NextResponse.json({ cues: state?.cues ?? [], glossary: state?.glossary ?? [], canEdit: canEditMedia(user, media), info: autoSubtitleInfo(media, Infinity, state) }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function PATCH(req: Request, { params }: Context) {
  const user = await getSessionUser();
  const media = await prisma.media.findFirst({ where: { id: (await params).id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound(); if (!canEditMedia(user, media)) return forbidden();
  try {
    const body = await req.json();
    if (!body || (!body.cue && body.glossary === undefined)) return NextResponse.json({ error: "변경할 자막이나 용어집을 입력하세요" }, { status: 400 });
    editTranscript(media, body);
    return NextResponse.json({ success: true });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "자막을 저장하지 못했습니다" }, { status: 400 }); }
}
