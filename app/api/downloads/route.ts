import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { isQueuePaused, kickQueue, queueStorageProblem, setQueuePaused } from "@/lib/download-queue";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

const RECENT_JOB_LIMIT = 50;
const FINISHED = ["DONE", "FAILED", "CANCELED"];

/** 대기열 목록 (최근 순) + 진행 중인 작업 수 + 일시정지 여부 + 저장 폴더(NAS) 연결 대기 이유 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const excluded = await prisma.media.findMany({ where: { NOT: visibleMediaWhere(user) }, select: { id: true, sourceUrl: true } });
  const visible = {
      AND: [
        { OR: [{ mediaId: null }, { mediaId: { notIn: excluded.map(media => media.id) } }] },
        { url: { notIn: excluded.flatMap(media => media.sourceUrl ? [media.sourceUrl] : []) } }
      ]
  };
  const [ongoing, recent] = await prisma.$transaction([
    prisma.downloadJob.findMany({ where: { ...visible, status: { in: ["QUEUED", "RUNNING"] } }, orderBy: { createdAt: "desc" } }),
    prisma.downloadJob.findMany({ where: { ...visible, status: { in: FINISHED } }, orderBy: { createdAt: "desc" }, take: RECENT_JOB_LIMIT }),
  ]);
  const jobs = [...ongoing, ...recent];
  const active = ongoing.length;
  if (ongoing.some(j => j.status === "QUEUED")) kickQueue();
  return NextResponse.json({ jobs, active, paused: isQueuePaused(), storageProblem: queueStorageProblem() });
}

/** 대기열 일시정지·다시 시작 { paused } */
export async function PATCH(req: Request) {
  if (!(await getSessionUser())) return unauthorized();
  const { paused } = await req.json().catch(() => ({})) as { paused?: unknown };
  if (typeof paused !== "boolean") return NextResponse.json({ error: "잘못된 요청입니다" }, { status: 400 });
  setQueuePaused(paused);
  return NextResponse.json({ paused });
}

/** 끝난 작업(완료·실패·취소)을 목록에서 지운다 */
export async function DELETE() {
  if (!(await getSessionUser())) return unauthorized();
  const { count } = await prisma.downloadJob.deleteMany({ where: { status: { in: FINISHED } } });
  return NextResponse.json({ removed: count });
}
