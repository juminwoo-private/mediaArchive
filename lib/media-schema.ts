import { prisma } from "@/lib/prisma";

let ready: Promise<void> | undefined;

/** 기존 DB에 시크릿·가사·휴지통 컬럼만 추가하며 영상·파일은 유지한다. 포터블 설치도 자동 적용한다. */
export function ensureMediaVisibilitySchema(): Promise<void> {
  ready ??= (async () => {
    const columns = await prisma.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Media")');
    if (!columns.length) return;
    const additions = [
      ["isHidden", "BOOLEAN NOT NULL DEFAULT false"],
      ["lyrics", "TEXT"],
      ["lyricsOffsetMs", "INTEGER NOT NULL DEFAULT 0"],
      ["deletedAt", "DATETIME"],
    ];
    for (const [name, definition] of additions) {
      if (columns.some(column => column.name === name)) continue;
      try {
        await prisma.$executeRawUnsafe(`ALTER TABLE "Media" ADD COLUMN "${name}" ${definition}`);
      } catch (error) {
        // 다른 서버 프로세스가 먼저 추가했으면 그대로 사용한다.
        const current = await prisma.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("Media")');
        if (!current.some(column => column.name === name)) throw error;
      }
    }
    const tuning = [
      'PRAGMA journal_mode = WAL',
      'PRAGMA busy_timeout = 5000',
      'CREATE INDEX IF NOT EXISTS "Person_name_idx" ON "Person"("name")',
      'CREATE INDEX IF NOT EXISTS "Media_deletedAt_isHidden_createdAt_idx" ON "Media"("deletedAt", "isHidden", "createdAt")',
      'CREATE INDEX IF NOT EXISTS "Media_deletedAt_isHidden_type_createdAt_idx" ON "Media"("deletedAt", "isHidden", "type", "createdAt")',
      'CREATE INDEX IF NOT EXISTS "Media_deletedAt_isHidden_recordedAt_idx" ON "Media"("deletedAt", "isHidden", "recordedAt")',
      'CREATE INDEX IF NOT EXISTS "Media_filePath_idx" ON "Media"("filePath")',
      'CREATE INDEX IF NOT EXISTS "Media_sourceUrl_idx" ON "Media"("sourceUrl")',
      'CREATE INDEX IF NOT EXISTS "DownloadJob_status_createdAt_idx" ON "DownloadJob"("status", "createdAt")',
      'CREATE INDEX IF NOT EXISTS "DownloadJob_mediaId_status_idx" ON "DownloadJob"("mediaId", "status")',
      'CREATE INDEX IF NOT EXISTS "Media_personId_idx" ON "Media"("personId")',
      'CREATE INDEX IF NOT EXISTS "Media_userId_idx" ON "Media"("userId")',
      'CREATE INDEX IF NOT EXISTS "MediaTag_tagId_idx" ON "MediaTag"("tagId")',
      'CREATE INDEX IF NOT EXISTS "Comment_mediaId_createdAt_idx" ON "Comment"("mediaId", "createdAt")',
      'CREATE INDEX IF NOT EXISTS "WatchProgress_userId_updatedAt_idx" ON "WatchProgress"("userId", "updatedAt")',
      'CREATE INDEX IF NOT EXISTS "WatchProgress_mediaId_idx" ON "WatchProgress"("mediaId")',
      'CREATE INDEX IF NOT EXISTS "Favorite_userId_createdAt_idx" ON "Favorite"("userId", "createdAt")',
      'CREATE INDEX IF NOT EXISTS "Favorite_mediaId_idx" ON "Favorite"("mediaId")',
      'CREATE INDEX IF NOT EXISTS "Playlist_userId_idx" ON "Playlist"("userId")',
      'CREATE INDEX IF NOT EXISTS "PlaylistItem_playlistId_position_idx" ON "PlaylistItem"("playlistId", "position")',
      'CREATE INDEX IF NOT EXISTS "PlaylistItem_mediaId_idx" ON "PlaylistItem"("mediaId")',
    ];
    for (const sql of tuning) {
      try {
        await prisma.$executeRawUnsafe(sql);
      } catch {
        // 일부 테스트 DB나 읽기 전용 환경에서는 인덱스 생성 실패를 치명 오류로 삼지 않는다.
      }
    }
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}
