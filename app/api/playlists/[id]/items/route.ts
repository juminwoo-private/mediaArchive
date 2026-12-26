import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { appendToPlaylist, findOwnPlaylist } from "@/lib/playlists";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { rememberChange } from "@/lib/action-undo";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function authorize(params: Params["params"]) {
  const user = await getSessionUser();
  if (!user) return { error: unauthorized() };
  const { id } = await params;
  if (!(await findOwnPlaylist(user, id))) return { error: notFound("재생목록을 찾을 수 없습니다") };
  return { id, user };
}

/** 영상 추가 { mediaId } */
export async function POST(req: Request, { params }: Params) {
  const auth = await authorize(params);
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const mediaId = body && typeof body === "object" ? (body as { mediaId?: unknown }).mediaId : undefined;
  if (typeof mediaId !== "string" || !(await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(auth.user) }, select: { id: true } }))) {
    return notFound("영상을 찾을 수 없습니다");
  }
  const added = await appendToPlaylist(auth.id, [mediaId]);
  return NextResponse.json({ added });
}

/** 순서 변경 { mediaIds: 새 순서 } — 목록에 없는 id는 무시 */
export async function PUT(req: Request, { params }: Params) {
  const auth = await authorize(params);
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const mediaIds = body && typeof body === "object" ? (body as { mediaIds?: unknown }).mediaIds : undefined;
  if (!Array.isArray(mediaIds) || !mediaIds.every((id): id is string => typeof id === "string")) {
    return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  }
  await prisma.$transaction(
    mediaIds.map((mediaId, position) =>
      prisma.playlistItem.updateMany({ where: { playlistId: auth.id, mediaId }, data: { position } })
    )
  );
  return NextResponse.json({ ok: true });
}

/** 영상 빼기 ?mediaId=… */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await authorize(params);
  if ("error" in auth) return auth.error;
  const mediaId = new URL(req.url).searchParams.get("mediaId") ?? "";
  const where = { playlistId_mediaId: { playlistId: auth.id, mediaId } };
  const item = await prisma.$transaction(async tx => {
    const current = await tx.playlistItem.findUnique({ where });
    if (current) await tx.playlistItem.delete({ where });
    return current;
  });
  return NextResponse.json({ ok: true, undo: item && rememberChange(auth.user.id, { kind: "playlist", item }) });
}
