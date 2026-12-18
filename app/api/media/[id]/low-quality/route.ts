import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { requestLowQuality } from "@/lib/media-transcode";
import { inspectAllowedMediaPath } from "@/lib/allowed-paths";

export const dynamic = "force-dynamic";

/** 720p 사본이 없으면 만들기 시작 → { status: ready | pending | unavailable } */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) }, select: { id: true, filePath: true } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!media.filePath) return NextResponse.json({ status: "unavailable" });
  const check = await inspectAllowedMediaPath();
  if ((await check(media.filePath)).kind !== "available") return NextResponse.json({ status: "unavailable" });
  return NextResponse.json({ status: await requestLowQuality(media) });
}
