import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { findDuplicateMedia } from "@/lib/media-db";
import { kickQueue, type JobOptions } from "@/lib/download-queue";
import { canViewMedia, visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/** 다운로드를 대기열에 추가한다. 실제 다운로드는 서버에서 백그라운드로 진행된다 (lib/download-queue.ts) */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const { url, memo, tagsString, personName, quality, recordedAt, subtitles, title, thumbnailUrl } = await req.json();
    if (!url) {
      return NextResponse.json({ error: "URL is required" }, { status: 400 });
    }

    // Duplicate check before queueing (YouTube는 주소 형식이 달라도 영상 ID로 비교)
    const existing = await findDuplicateMedia(url);
    if (existing) {
      return NextResponse.json(
        { error: canViewMedia(user, existing) ? `이미 등록된 링크입니다. (제목: ${existing.title})` : "이 링크는 추가할 수 없습니다." },
        { status: 409 }
      );
    }
    const pending = await prisma.downloadJob.findFirst({ where: { url, status: { in: ["QUEUED", "RUNNING"] } } });
    if (pending) {
      return NextResponse.json({ error: "이미 대기열에 있는 링크입니다." }, { status: 409 });
    }

    const options: JobOptions = { personName, tagsString, memo, recordedAt: recordedAt || null, subtitles: Boolean(subtitles) };
    const job = await prisma.downloadJob.create({
      data: {
        url,
        quality: quality || "best",
        options: JSON.stringify(options),
        // 미리보기에서 받은 제목·썸네일로 대기열 목록을 바로 알아볼 수 있게 한다
        title: typeof title === "string" ? title : null,
        thumbnailUrl: typeof thumbnailUrl === "string" ? thumbnailUrl : null,
        userId: user?.id ?? null,
      },
    });
    kickQueue();

    return NextResponse.json({ job }, { status: 202 });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function GET() {
  try {
    const user = await getSessionUser();
    const media = await prisma.media.findMany({
      where: visibleMediaWhere(user),
      orderBy: { createdAt: "desc" },
      include: {
        person: true,
        tags: { include: { tag: true } }
      }
    });
    return NextResponse.json(media);
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
