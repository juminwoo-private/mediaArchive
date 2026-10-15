import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const user = await getSessionUser();
    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) }, select: { id: true } });
    if (!media) return NextResponse.json({ ok: false }, { status: 404 });
    await prisma.media.update({ where: { id }, data: { viewCount: { increment: 1 } } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
}
