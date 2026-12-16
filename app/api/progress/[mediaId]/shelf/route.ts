import { NextResponse } from "next/server";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { hideContinueItem, restoreContinueItem } from "@/lib/watch-shelf";

type Params = { params: Promise<{ mediaId: string }> };

async function shelfOwner({ params }: Params) {
  const [user, { mediaId }] = await Promise.all([getSessionUser(), params]);
  if (!user) return unauthorized();
  const media = await prisma.media.findFirst({
    where: { id: mediaId, AND: visibleMediaWhere(user) },
    select: { id: true },
  });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  return { userId: user.id, mediaId };
}

export async function PUT(_req: Request, context: Params) {
  const owner = await shelfOwner(context);
  if (owner instanceof Response) return owner;
  const token = await hideContinueItem(owner.userId, owner.mediaId);
  return NextResponse.json({ token });
}

export async function DELETE(req: Request, context: Params) {
  const owner = await shelfOwner(context);
  if (owner instanceof Response) return owner;
  const body = await req.json().catch(() => null);
  if (typeof body?.token !== "string" || !body.token) {
    return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  }
  await restoreContinueItem(owner.userId, owner.mediaId, body.token);
  return NextResponse.json({ ok: true });
}
