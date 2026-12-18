import { NextResponse } from "next/server";
import { forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { revokeManagedShareLink } from "@/lib/share-links";

type Context = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const { id } = await params;
  const mediaId = new URL(request.url).searchParams.get("mediaId")?.trim() || undefined;
  const outcome = await revokeManagedShareLink(user, id, mediaId);

  if (outcome === "not_found") return notFound("공유 링크를 찾을 수 없습니다.");
  if (outcome === "forbidden") return forbidden("이 공유 링크를 해제할 권한이 없습니다.");

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
}
