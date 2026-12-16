import { NextResponse } from "next/server";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { setWatchLater } from "@/lib/watch-shelf";

type Params = { params: Promise<{ mediaId: string }> };

async function watchLaterOwner({ params }: Params) {
  const [user, { mediaId }] = await Promise.all([getSessionUser(), params]);
  if (!user) return unauthorized();
  const media = await prisma.media.findFirst({
    where: { id: mediaId, AND: visibleMediaWhere(user), type: "VIDEO" },
    select: { id: true },
  });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  return { userId: user.id, mediaId };
}

async function change(context: Params, saved: boolean) {
  const owner = await watchLaterOwner(context);
  if (owner instanceof Response) return owner;
  await setWatchLater(owner.userId, owner.mediaId, saved);
  return NextResponse.json({ saved });
}

export async function PUT(_req: Request, context: Params) {
  return change(context, true);
}

export async function DELETE(_req: Request, context: Params) {
  return change(context, false);
}
