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
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}
