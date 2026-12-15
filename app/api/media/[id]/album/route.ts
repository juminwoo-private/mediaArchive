import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { lookupVideoAlbum } from "@/lib/media-album";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await getSessionUser();
    const media = await prisma.media.findFirst({
      where: { id, AND: visibleMediaWhere(session) },
      select: {
        id: true,
        title: true,
        memo: true,
        type: true,
        person: { select: { name: true } },
      },
    });
    if (!media) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (media.type !== "VIDEO") {
      return NextResponse.json({ album: null }, { headers: { "Cache-Control": "private, max-age=3600" } });
    }
    const album = await lookupVideoAlbum({
      title: media.title,
      memo: media.memo,
      artistName: media.person?.name,
    });
    return NextResponse.json(
      { album },
      { headers: { "Cache-Control": album ? "private, max-age=3600" : "private, no-store" } },
    );
  } catch (error) {
    console.error("[api/media/[id]/album GET]", error);
    return NextResponse.json({ album: null }, { status: 200 });
  }
}
