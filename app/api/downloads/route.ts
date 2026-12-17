import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { getDownloadStage, isQueuePaused, kickQueue, queueStorageProblem, setQueuePaused } from "@/lib/download-queue";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { downloadDirectory, getDownloadStorageStatus } from "@/lib/media-storage";

export const dynamic = "force-dynamic";

const RECENT_JOB_LIMIT = 50;
const FINISHED = ["DONE", "FAILED", "CANCELED"];

/** 대기열 목록과 다운로드 저장소 상태 (summary=1은 배지용 요약, storage=1은 저장소도 확인) */
export async function GET(req?: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const params = req ? new URL(req.url).searchParams : null;
  const summaryOnly = params?.get("summary") === "1";
  const excluded = await prisma.media.findMany({ where: { NOT: visibleMediaWhere(user) }, select: { id: true, sourceUrl: true } });
  const visible = {
    AND: [
      ...(user.role !== "ADMIN" ? [{ userId: user.id }] : []),
      { OR: [{ mediaId: null }, { mediaId: { notIn: excluded.map(media => media.id) } }] },
      { url: { notIn: excluded.flatMap(media => media.sourceUrl ? [media.sourceUrl] : []) } },
    ],
  };
  if (summaryOnly) {
    const ongoing = await prisma.downloadJob.findMany({
      where: { ...visible, status: { in: ["QUEUED", "RUNNING"] } },
      select: { status: true },
    });
    const active = ongoing.length;
    const hasQueued = ongoing.some(j => j.status === "QUEUED");
    if (hasQueued) kickQueue();
    const storage = params?.get("storage") === "1" ? { storage: await getDownloadStorageStatus(await downloadDirectory()) } : {};
    return NextResponse.json(
      { active, paused: isQueuePaused(), storageProblem: hasQueued ? queueStorageProblem() : null, summary: true, ...storage },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const [ongoing, recent] = await prisma.$transaction([
    prisma.downloadJob.findMany({ where: { ...visible, status: { in: ["QUEUED", "RUNNING"] } }, orderBy: { createdAt: "desc" } }),
    prisma.downloadJob.findMany({ where: { ...visible, status: { in: FINISHED } }, orderBy: { createdAt: "desc" }, take: RECENT_JOB_LIMIT }),
  ]);
  const jobs = [...ongoing, ...recent].map(job => ({
    ...job,
    stage: job.status === "RUNNING" ? getDownloadStage?.(job.id) ?? null : null,
  }));
  const active = ongoing.length;
  const hasQueued = ongoing.some(j => j.status === "QUEUED");
  if (hasQueued) kickQueue();
  const storage = await getDownloadStorageStatus(await downloadDirectory());
  return NextResponse.json(
    { jobs, active, paused: isQueuePaused(), storageProblem: hasQueued ? queueStorageProblem() : null, storage },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/** 대기열 일시정지·다시 시작 { paused } */
export async function PATCH(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (user.role !== "ADMIN") {
    return NextResponse.json({ error: "관리자만 대기열을 제어할 수 있습니다" }, { status: 403 });
  }
  const { paused } = await req.json().catch(() => ({})) as { paused?: unknown };
  if (typeof paused !== "boolean") return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  setQueuePaused(paused);
  return NextResponse.json({ paused });
}

/** 끝난 작업(완료·실패·취소)을 목록에서 지운다 */
export async function DELETE() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const excluded = await prisma.media.findMany({ where: { NOT: visibleMediaWhere(user) }, select: { id: true, sourceUrl: true } });
  const { count } = await prisma.downloadJob.deleteMany({
    where: {
      status: { in: FINISHED },
      ...(user.role !== "ADMIN" ? { userId: user.id } : {}),
      OR: [{ mediaId: null }, { mediaId: { notIn: excluded.map(media => media.id) } }],
      url: { notIn: excluded.flatMap(media => media.sourceUrl ? [media.sourceUrl] : []) },
    },
  });
  return NextResponse.json({ removed: count });
}
