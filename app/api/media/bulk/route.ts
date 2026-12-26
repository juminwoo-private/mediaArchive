import { moveToTrash, TrashError } from "@/lib/trash-files";
import { invalidateHide } from "@/lib/action-undo";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { addTags, resolvePersonId } from "@/lib/media-db";
import { refreshInfoFiles } from "@/lib/media-info-file";
import { appendToPlaylist, findOwnPlaylist } from "@/lib/playlists";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { QUALITY_OPTIONS } from "@/lib/media-form";
import { kickQueue, type JobOptions } from "@/lib/download-queue";
import { convertMediaToLinks } from "@/lib/convert-to-link";
import { isExternalLinkPath } from "@/lib/external-media";
import { scheduleLibrarySearchWarmup } from "@/lib/library-search";

export const dynamic = "force-dynamic";

type BulkAction = "addTags" | "setPerson" | "addToPlaylist" | "delete" | "redownload" | "convertToLink" | "hide" | "unhide";

/**
 * 여러 영상 한 번에 편집 { ids, action, value }
 * - 수정·삭제는 권한 있는 영상(관리자 또는 본인이 추가한 영상)에만 적용하고, 건너뛴 개수를 함께 돌려준다.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "올바른 요청 형식이 아닙니다" }, { status: 400 });
  }
  const { ids, action, value } = body as { ids?: unknown; action?: BulkAction; value?: unknown };
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every(id => typeof id === "string")) {
    return NextResponse.json({ error: "선택한 영상이 없습니다" }, { status: 400 });
  }
  const text = typeof value === "string" ? value : "";

  if (action === "addToPlaylist") {
    if (!(await findOwnPlaylist(user, text))) return notFound("재생목록을 찾을 수 없습니다");
    const found = await prisma.media.findMany({ where: { id: { in: ids }, AND: visibleMediaWhere(user) }, select: { id: true } });
    const added = await appendToPlaylist(text, found.map(m => m.id));
    return NextResponse.json({ applied: added, skipped: ids.length - added });
  }

  const medias = await prisma.media.findMany({ where: { id: { in: ids }, AND: visibleMediaWhere(user) } });
  const editable = medias.filter(m => canEditMedia(user, m));
  const editableIds = editable.map(m => m.id);
  const skipped = ids.length - editable.length;

  switch (action) {
    case "hide":
    case "unhide": {
      const isHidden = action === "hide";
      const result = await prisma.media.updateMany({
        where: { id: { in: editableIds }, AND: [visibleMediaWhere(user), { isHidden: !isHidden }, ...(user.role === "ADMIN" ? [] : [{ userId: user.id }])] },
        data: { isHidden },
      });
      for (const id of editableIds) invalidateHide(id);
      refreshInfoFiles(editableIds);
      return NextResponse.json({ applied: result.count, skipped: new Set(ids).size - result.count });
    }
    case "addTags":
      if (!text.trim()) return NextResponse.json({ error: "추가할 태그를 입력하세요" }, { status: 400 });
      await prisma.$transaction(tx => addTags(tx, editableIds, text));
      if (editableIds.length > 0) scheduleLibrarySearchWarmup();
      refreshInfoFiles(editableIds);
      break;
    case "setPerson":
      await prisma.$transaction(async tx => {
        const personId = await resolvePersonId(tx, text);
        await tx.media.updateMany({ where: { id: { in: editableIds } }, data: { personId } });
      });
      if (editableIds.length > 0) scheduleLibrarySearchWarmup();
      refreshInfoFiles(editableIds);
      break;
    case "delete": {
      try {
        const deletedAt = await moveToTrash(editable);
        return NextResponse.json({
          applied: editable.length,
          skipped,
          trashed: editableIds.map(id => ({ id, deletedAt })),
        });
      } catch (error) {
        if (error instanceof TrashError) {
          return NextResponse.json({ error: error.message }, { status: error.status });
        }
        throw error;
      }
    }
    case "redownload": {
      // 원본 주소가 있고 아직 대기열에 없는 영상만 "다시 받기" 작업으로 넣는다
      const quality = QUALITY_OPTIONS.some(o => o.value === text) ? text : "best";
      const applied = await prisma.$transaction(async tx => {
        const pending = await tx.downloadJob.findMany({ where: { status: { in: ["QUEUED", "RUNNING"] } }, select: { url: true, mediaId: true } });
        const pendingUrls = new Set(pending.map(j => j.url));
        const pendingIds = new Set(pending.map(j => j.mediaId));
        const targets = editable.filter(m => m.sourceUrl && !pendingUrls.has(m.sourceUrl) && !pendingIds.has(m.id));
        await tx.downloadJob.createMany({
          data: targets.map(m => ({
            url: m.sourceUrl!,
            quality,
            options: JSON.stringify({ replaceMediaId: m.id } satisfies JobOptions),
            title: m.title,
            mediaId: m.id,
            userId: user.id,
          })),
        });
        return targets.length;
      });
      if (applied > 0) kickQueue();
      return NextResponse.json({ applied, skipped: ids.length - applied });
    }
    case "convertToLink": {
      const targets = editable.filter(m => !isExternalLinkPath(m.filePath) && Boolean(m.sourceUrl));
      const convertedIds: string[] = [];
      let freedBytes = 0;
      let remainingFiles = 0;
      let firstError = "";
      for (const [index, res] of (await convertMediaToLinks(targets)).entries()) {
        if (res.ok) {
          convertedIds.push(targets[index].id);
          freedBytes += res.freedBytes;
          remainingFiles += res.remainingFiles;
        } else if (!firstError) {
          firstError = res.error;
        }
      }
      return NextResponse.json({ applied: convertedIds.length, skipped: ids.length - convertedIds.length, convertedIds, freedBytes, remainingFiles, firstError });
    }
    default:
      return NextResponse.json({ error: "알 수 없는 작업입니다" }, { status: 400 });
  }
  return NextResponse.json({ applied: editable.length, skipped });
}
