import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { cancelJob, kickQueue, moveJobToFront } from "@/lib/download-queue";
import { canViewMedia, visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function editableJob(id: string) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const job = await prisma.downloadJob.findUnique({ where: { id } });
  if (!job) return notFound("작업을 찾을 수 없습니다");
  let replaceMediaId: unknown;
  try {
    replaceMediaId = (JSON.parse(job.options || "{}") as { replaceMediaId?: unknown }).replaceMediaId;
  } catch {
    replaceMediaId = undefined;
  }
  const linkedMedia = await prisma.media.findMany({
    where: { OR: [...(job.mediaId ? [{ id: job.mediaId }] : []), { sourceUrl: job.url }] },
    select: { isHidden: true, userId: true },
  });
  if (linkedMedia.some(item => !canViewMedia(user, item))) return notFound("작업을 찾을 수 없습니다");
  if (user.role !== "ADMIN" && job.userId !== user.id) return forbidden();
  if (typeof replaceMediaId === "string") {
    const media = await prisma.media.findFirst({ where: { id: replaceMediaId, AND: visibleMediaWhere(user) } });
    if (!media) return notFound("작업을 찾을 수 없습니다");
    if (!canEditMedia(user, media)) return forbidden();
  }
  return { user, job };
}

/** 다시 시도: 실패·취소된 작업을 대기열 끝에 다시 넣는다 */
export async function POST(_req: Request, { params }: Params) {
  const { id } = await params;
  const target = await editableJob(id);
  if (target instanceof Response) return target;
  const { job } = target;
  if (job.status !== "FAILED" && job.status !== "CANCELED") {
    return NextResponse.json({ error: "실패하거나 취소된 작업만 다시 시도할 수 있습니다" }, { status: 400 });
  }
  const updated = await prisma.downloadJob.update({
    where: { id },
    data: { status: "QUEUED", progress: 0, error: null, createdAt: new Date() },
  });
  kickQueue();
  return NextResponse.json({ job: updated });
}

/** 맨 앞으로: 대기 중인 작업을 다음 차례로 올린다 */
export async function PATCH(_req: Request, { params }: Params) {
  const { id } = await params;
  const target = await editableJob(id);
  if (target instanceof Response) return target;
  if (!(await moveJobToFront(id))) return NextResponse.json({ error: "대기 중인 작업만 순서를 바꿀 수 있습니다" }, { status: 400 });
  return NextResponse.json({ moved: true });
}

/** 진행 중·대기 중이면 취소, 끝난 작업이면 목록에서 삭제 */
export async function DELETE(_req: Request, { params }: Params) {
  const { id } = await params;
  const target = await editableJob(id);
  if (target instanceof Response) return target;
  if (await cancelJob(id)) return NextResponse.json({ canceled: true });
  const { count } = await prisma.downloadJob.deleteMany({ where: { id } });
  if (count === 0) return notFound("작업을 찾을 수 없습니다");
  return NextResponse.json({ removed: true });
}
