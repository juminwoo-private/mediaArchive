import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { findOwnPlaylist, normalizePlaylistName } from "@/lib/playlists";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** 이름 변경 */
export async function PATCH(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!(await findOwnPlaylist(user, id))) return notFound("재생목록을 찾을 수 없습니다");

  const body = await req.json().catch(() => null);
  const name = normalizePlaylistName(body && typeof body === "object" ? (body as { name?: unknown }).name : undefined);
  if (!name) return NextResponse.json({ error: "재생목록 이름을 입력하세요" }, { status: 400 });
  const playlist = await prisma.playlist.update({ where: { id }, data: { name } });
  return NextResponse.json({ playlist: { id: playlist.id, name: playlist.name } });
}

/** 재생목록 삭제 (영상은 그대로 남는다) */
export async function DELETE(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!(await findOwnPlaylist(user, id))) return notFound("재생목록을 찾을 수 없습니다");
  await prisma.playlist.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
