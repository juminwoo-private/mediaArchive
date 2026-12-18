import { NextResponse } from "next/server";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { setArtistFollow } from "@/lib/artist-follow";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ id: string }> };

async function updateFollow({ params }: Context, following: boolean) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const { id: personId } = await params;
  if (following) {
    const visiblePerson = await prisma.person.findFirst({
      where: { id: personId, medias: { some: visibleMediaWhere(user) } },
      select: { id: true },
    });
    if (!visiblePerson) return notFound();
  }
  if (!await setArtistFollow(user.id, personId, following)) return notFound();
  return NextResponse.json({ following });
}

export function PUT(_request: Request, context: Context) {
  return updateFollow(context, true);
}

export function DELETE(_request: Request, context: Context) {
  return updateFollow(context, false);
}
