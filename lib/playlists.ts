// 재생목록 API 공용 헬퍼 (서버 전용)
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";

export const PLAYLIST_NAME_MAX = 60;

/** 이름 앞뒤 공백 제거·길이 제한. 비어 있으면 null */
export function normalizePlaylistName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ").slice(0, PLAYLIST_NAME_MAX);
  return name || null;
}

/** 본인 재생목록만 다룰 수 있다 (관리자 포함) */
export async function findOwnPlaylist(user: SessionUser, playlistId: string) {
  const playlist = await prisma.playlist.findUnique({ where: { id: playlistId } });
  return playlist && playlist.userId === user.id ? playlist : null;
}

/** 재생목록 끝에 영상을 추가 (이미 있으면 그대로) */
export async function appendToPlaylist(playlistId: string, mediaIds: string[]) {
  const uniqueIds = [...new Set(mediaIds)];
  if (!uniqueIds.length) return 0;
  return prisma.$transaction(async tx => {
    const last = await tx.playlistItem.findFirst({ where: { playlistId }, orderBy: { position: "desc" } });
    const existing = new Set(
      (await tx.playlistItem.findMany({ where: { playlistId, mediaId: { in: uniqueIds } }, select: { mediaId: true } }))
        .map(i => i.mediaId)
    );
    const toAdd = uniqueIds.filter(id => !existing.has(id));
    let position = (last?.position ?? -1) + 1;
    let added = 0;
    for (const mediaId of toAdd) {
      try {
        await tx.playlistItem.create({ data: { playlistId, mediaId, position: position++ } });
        added++;
      } catch (error) {
        if ((error as { code?: string })?.code !== "P2002") throw error;
      }
    }
    if (added > 0) {
      await tx.playlist.update({ where: { id: playlistId }, data: { updatedAt: new Date() } });
    }
    return added;
  });
}
