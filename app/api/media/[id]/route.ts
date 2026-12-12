import { moveToTrash } from "@/lib/trash-files";
import { archiveImportedSubtitles } from "@/lib/imported-subtitles";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { replaceTags, resolvePersonId } from "@/lib/media-db";
import { validateLyricsInput } from "@/lib/lyrics";
import { validateMediaFilePath } from "@/lib/allowed-paths";

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    // Find media to get file path
    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(session) } });
    if (!media) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const userRole = session.role;
    const userId = session.id;
    if (userRole !== "ADMIN" && media.userId !== userId) {
      return NextResponse.json({ error: "Forbidden: You can only delete your own media" }, { status: 403 });
    }

    // 파일·댓글·재생목록·이어보기는 보존하고 목록에서만 숨긴다.
    const deletedAt = await moveToTrash([media]);

    return NextResponse.json({ success: true, trashed: [{ id, deletedAt }] });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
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

    const userRole = session.role;
    const userId = session.id;
    if (userRole !== "ADMIN" && media.userId !== userId) {
      return NextResponse.json({ error: "Forbidden: You can only edit your own media" }, { status: 403 });
    }

    const { personName, tagsString, memo, recordedAt, title, sourceUrl, filePath, thumbnailPath, lyrics, lyricsOffsetMs } = await req.json();
    for (const [value, previous, thumbnail] of [[filePath, media.filePath, false], [thumbnailPath, media.thumbnailPath, true]] as const) {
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
      if (title !== undefined) updateData.title = title;
      if (memo !== undefined) updateData.memo = memo;
      if (recordedAt !== undefined) updateData.recordedAt = recordedAt ? new Date(recordedAt) : null;
      if (personName !== undefined) updateData.personId = await resolvePersonId(tx, personName);
      if (sourceUrl !== undefined) updateData.sourceUrl = sourceUrl;
      if (filePath !== undefined && filePath !== media.filePath) {
        await archiveImportedSubtitles(media, tx);
        updateData.filePath = filePath;
      }
      if (thumbnailPath !== undefined) updateData.thumbnailPath = thumbnailPath;
      if (lyrics !== undefined) updateData.lyrics = lyrics?.trim() || null;
      if (lyricsOffsetMs !== undefined) updateData.lyricsOffsetMs = lyricsOffsetMs;

      const saved = await tx.media.update({ where: { id, filePath: media.filePath, deletedAt: null }, data: updateData });
      if (tagsString !== undefined) await replaceTags(tx, id, tagsString);
      return saved;
    });

    return NextResponse.json(updatedMedia);
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
