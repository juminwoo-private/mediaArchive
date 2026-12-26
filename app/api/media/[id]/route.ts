import { moveToTrash, TrashError } from "@/lib/trash-files";
import { archiveImportedSubtitles } from "@/lib/imported-subtitles";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { replaceTags, resolvePersonId } from "@/lib/media-db";
import { refreshInfoFiles } from "@/lib/media-info-file";
import { invalidateTranscodeState } from "@/lib/media-transcode";
import { invalidateAutoSubtitles } from "@/lib/auto-subtitles";
import { recordedDateError } from "@/lib/local-date";
import { validateLyricsInput } from "@/lib/lyrics";
import { validateMediaFilePath } from "@/lib/allowed-paths";
import { validateExternalMediaUrl } from "@/lib/url-safety";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(session) } });
    if (!media) return NextResponse.json({ error: "Not found" }, { status: 404 });

    if (session.role !== "ADMIN" && media.userId !== session.id) {
      return NextResponse.json({ error: "Forbidden: You can only delete your own media" }, { status: 403 });
    }

    // 파일·댓글·재생목록·이어보기는 보존하고 목록에서만 숨긴다.
    const deletedAt = await moveToTrash([media]);

    return NextResponse.json({ success: true, trashed: [{ id, deletedAt }] });
  } catch (error: unknown) {
    if (error instanceof TrashError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/media/[id] DELETE]", error);
    return NextResponse.json({ error: "미디어를 삭제하지 못했습니다." }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(session) } });
    if (!media) return NextResponse.json({ error: "Not found" }, { status: 404 });

    if (session.role !== "ADMIN" && media.userId !== session.id) {
      return NextResponse.json({ error: "Forbidden: You can only edit your own media" }, { status: 403 });
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json({ error: "올바른 JSON 요청 본문이 필요합니다" }, { status: 400 });
    }
    const { personName, tagsString, memo, recordedAt, title, sourceUrl, filePath, thumbnailPath, lyrics, lyricsOffsetMs } =
      rawBody as Record<string, unknown>;

    if (title !== undefined && (typeof title !== "string" || !title.trim() || title.trim().length > 500)) {
      return NextResponse.json({ error: "제목은 1~500자 문자열이어야 합니다" }, { status: 400 });
    }
    if (memo !== undefined && memo !== null && (typeof memo !== "string" || memo.length > 10000)) {
      return NextResponse.json({ error: "메모는 10000자 이하 문자열이어야 합니다" }, { status: 400 });
    }
    if (personName !== undefined && personName !== null && typeof personName !== "string") {
      return NextResponse.json({ error: "올바르지 않은 인물 이름입니다" }, { status: 400 });
    }
    if (tagsString !== undefined && tagsString !== null && typeof tagsString !== "string") {
      return NextResponse.json({ error: "올바르지 않은 태그 형식입니다" }, { status: 400 });
    }

    let parsedRecordedAt: Date | null | undefined;
    if (recordedAt !== undefined) {
      if (recordedAt === null || recordedAt === "") {
        parsedRecordedAt = null;
      } else if (typeof recordedAt === "string" || typeof recordedAt === "number") {
        const dateError = recordedDateError(recordedAt);
        if (dateError) return NextResponse.json({ error: dateError }, { status: 400 });
        parsedRecordedAt = new Date(recordedAt);
      } else {
        return NextResponse.json({ error: "올바르지 않은 촬영/녹화 날짜입니다" }, { status: 400 });
      }
    }

    let validatedSourceUrl: string | null | undefined;
    if (sourceUrl !== undefined) {
      if (sourceUrl === null || (typeof sourceUrl === "string" && !sourceUrl.trim())) {
        validatedSourceUrl = null;
      } else {
        const check = validateExternalMediaUrl(sourceUrl);
        if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
        validatedSourceUrl = check.url;
      }
    }

    const normalizedThumbPath =
      thumbnailPath === undefined
        ? undefined
        : thumbnailPath === null || (typeof thumbnailPath === "string" && !thumbnailPath.trim())
          ? null
          : thumbnailPath;

    if (filePath !== undefined && typeof filePath !== "string") {
      return NextResponse.json({ error: "영상 파일 경로를 입력하세요" }, { status: 400 });
    }
    if (normalizedThumbPath !== undefined && normalizedThumbPath !== null && typeof normalizedThumbPath !== "string") {
      return NextResponse.json({ error: "올바른 썸네일 경로를 입력하세요" }, { status: 400 });
    }

    for (const [value, previous, thumbnail] of [[filePath, media.filePath, false], [normalizedThumbPath, media.thumbnailPath, true]] as const) {
      if (value === undefined || (value ?? "") === (previous ?? "")) continue;
      if (session.role !== "ADMIN") return NextResponse.json({ error: "관리자만 파일 경로를 바꿀 수 있습니다" }, { status: 403 });
      const pathError = await validateMediaFilePath(value, thumbnail);
      if (pathError) return NextResponse.json({ error: pathError }, { status: 400 });
    }
    const lyricsError = validateLyricsInput(lyrics, lyricsOffsetMs);
    if (lyricsError) return NextResponse.json({ error: lyricsError }, { status: 400 });

    // 영상 정보·인물·태그를 한 트랜잭션으로 저장 (중간 실패 시 일부만 바뀌지 않게)
    const updatedMedia = await prisma.$transaction(async tx => {
      const updateData: Record<string, unknown> = {};
      if (typeof title === "string") updateData.title = title.trim();
      if (memo !== undefined) updateData.memo = memo;
      if (parsedRecordedAt !== undefined) updateData.recordedAt = parsedRecordedAt;
      if (personName !== undefined) updateData.personId = await resolvePersonId(tx, typeof personName === "string" ? personName : "");
      if (validatedSourceUrl !== undefined) updateData.sourceUrl = validatedSourceUrl;
      if (typeof filePath === "string" && filePath !== media.filePath) {
        await archiveImportedSubtitles(media, tx);
        await tx.settings.deleteMany({ where: { key: "INTEGRITY:" + id } });
        updateData.filePath = filePath;
      }
      if (normalizedThumbPath !== undefined && (normalizedThumbPath ?? "") !== (media.thumbnailPath ?? "")) {
        updateData.thumbnailPath = normalizedThumbPath;
      }
      if (lyrics !== undefined) updateData.lyrics = typeof lyrics === "string" && lyrics.trim() ? lyrics.trim() : null;
      if (lyricsOffsetMs !== undefined) updateData.lyricsOffsetMs = lyricsOffsetMs;

      const saved = await tx.media.update({ where: { id, filePath: media.filePath, deletedAt: null }, data: updateData });
      if (tagsString !== undefined) await replaceTags(tx, id, typeof tagsString === "string" ? tagsString : "");
      return saved;
    });

    if (typeof filePath === "string" && filePath !== media.filePath) {
      invalidateTranscodeState?.(id, media.filePath);
      invalidateTranscodeState?.(id, filePath);
      invalidateAutoSubtitles?.(id);
    }
    refreshInfoFiles([id]);
    return NextResponse.json(updatedMedia);
  } catch (error: unknown) {
    console.error("[api/media/[id] PATCH]", error);
    return NextResponse.json({ error: "미디어 정보를 저장하지 못했습니다." }, { status: 500 });
  }
}
