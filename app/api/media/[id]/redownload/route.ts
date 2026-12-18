import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getSessionUser, canEditMedia, unauthorized, forbidden } from "@/lib/api-auth";
import { activeRedownloadWhere, cancelJob, getDownloadStage, isEstimatedDownloadSize, kickQueue } from "@/lib/download-queue";
import { ALLOWED_MEDIA_QUALITIES, validateExternalMediaUrl } from "@/lib/url-safety";

type Params = { params: Promise<{ id: string }> };

async function editableMedia(id: string) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media) return NextResponse.json({ error: "영상을 찾을 수 없습니다." }, { status: 404 });
  if (!canEditMedia(user, media)) return forbidden();
  return { media, user };
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const target = await editableMedia(id);
  if (target instanceof Response) return target;
  const { media, user } = target;
  const checked = validateExternalMediaUrl(media.sourceUrl);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const body = await req.json().catch(() => null);
  const quality = ALLOWED_MEDIA_QUALITIES.has(body?.quality) ? String(body.quality) : "best";
  const job = await prisma.$transaction(async tx => {
    const existing = await tx.downloadJob.findFirst({ where: activeRedownloadWhere(id) });
    if (existing) return existing;
    return tx.downloadJob.create({ data: {
      url: checked.url, quality, title: media.title, mediaId: id, userId: user.id,
      options: JSON.stringify({ replaceMediaId: id }),
    } });
  });
  kickQueue();

  // 기존 재생·수정 화면에는 같은 작업의 진행률만 전달한다. 연결 종료는 작업을 취소하지 않는다.
  let stopped = false;
  let first = true;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async pull(controller) {
      if (!first) await new Promise(resolve => setTimeout(resolve, 750));
      first = false;
      if (stopped) return;
      const current = await prisma.downloadJob.findUnique({ where: { id: job.id } });
      let payload;
      if (current?.status === "DONE") {
        const saved = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) }, select: { filePath: true, thumbnailPath: true } });
        payload = saved ? { success: true, media: saved } : { error: "영상 정보를 확인할 수 없습니다." };
      } else if (!current || current.status === "FAILED") {
        payload = { error: current?.error || "다운로드 작업을 찾을 수 없습니다." };
      } else if (current.status === "CANCELED") {
        payload = { canceled: true };
      } else {
        payload = {
          status: current.status,
          stage: current.status === "RUNNING" ? (getDownloadStage?.(job.id) ?? null) : null,
          progress: current.progress,
          totalBytes: current.totalBytes,
          estimated: isEstimatedDownloadSize(job.id),
        };
      }
      if (stopped) return;
      controller.enqueue(encoder.encode(JSON.stringify(payload) + "\n"));
      if (!("progress" in payload)) controller.close();
    },
    cancel() { stopped = true; },
  });
  return new NextResponse(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Download-Job": job.id } });
}

export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  const target = await editableMedia(id);
  if (target instanceof Response) return target;
  const jobId = new URL(req.url).searchParams.get("job");
  const job = await prisma.downloadJob.findFirst({ where: { ...activeRedownloadWhere(id), ...(jobId ? { id: jobId } : {}) } });
  return NextResponse.json({ canceled: job ? await cancelJob(job.id) : false });
}
