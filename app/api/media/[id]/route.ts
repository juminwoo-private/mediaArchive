import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { replaceTags, resolvePersonId } from "@/lib/media-db";
import { deleteMediaFiles } from "@/lib/media-files";
import { validateLyricsInput } from "@/lib/lyrics";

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

    // Delete related mappings first (SQLite might complain if no cascade delete)
    await prisma.mediaTag.deleteMany({ where: { mediaId: id } });

    // Delete from DB
    await prisma.media.delete({ where: { id } });

    // Delete files (영상·썸네일·자막)
    deleteMediaFiles(media);

    return NextResponse.json({ success: true });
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
      if (filePath !== undefined) updateData.filePath = filePath;
      if (thumbnailPath !== undefined) updateData.thumbnailPath = thumbnailPath;
      if (lyrics !== undefined) updateData.lyrics = lyrics?.trim() || null;
      if (lyricsOffsetMs !== undefined) updateData.lyricsOffsetMs = lyricsOffsetMs;

      const media = await tx.media.update({ where: { id }, data: updateData });
      if (tagsString !== undefined) await replaceTags(tx, id, tagsString);
      return media;
    });

    return NextResponse.json(updatedMedia);
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
