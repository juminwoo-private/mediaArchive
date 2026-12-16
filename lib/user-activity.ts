// 사용자 방문·쇼츠 기록 (서버 전용). 모든 기기에서 같은 NEW 표시·연속 방문·쇼츠 기록을 보도록 DB에 둔다.
import { prisma } from "@/lib/prisma";

let ready: Promise<void> | undefined;

// prisma/schema.prisma의 LastVisit, VisitDay, ShortsWatch와 같은 정의 (prisma migrate diff 출력)
const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS "LastVisit" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "at" DATETIME NOT NULL,
    CONSTRAINT "LastVisit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "VisitDay" (
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    PRIMARY KEY ("userId", "day"),
    CONSTRAINT "VisitDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "ShortsWatch" (
    "userId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "sec" INTEGER NOT NULL,
    PRIMARY KEY ("userId", "mediaId", "day"),
    CONSTRAINT "ShortsWatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ShortsWatch_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
];

/** 기존 DB에 방문·쇼츠 기록 표만 추가한다 (기존 표·데이터는 그대로, 포터블 설치도 자동 적용) */
export function ensureActivitySchema(): Promise<void> {
  ready ??= (async () => {
    for (const sql of CREATE_TABLES) await prisma.$executeRawUnsafe(sql);
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}



/** 서버 기준 날짜 "2026-10-06" */
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** 연속 방문 일수. 지금 보고 있으니 오늘은 방문한 것으로 치고, 어제부터 거꾸로 이어진 날을 센다 */
export async function getVisitStreak(userId: string): Promise<number> {
  const rows = await prisma.visitDay.findMany({ where: { userId }, select: { day: true } });
  const days = new Set(rows.map(r => r.day));
  const day = new Date();
  let streak = 1;
  for (day.setDate(day.getDate() - 1); days.has(dayKey(day)); day.setDate(day.getDate() - 1)) streak++;
  return streak;
}

/** 오늘 포함 최근 7일 동안 쇼츠로 본 영상 수·시간(분) */
export async function getShortsWeek(userId: string, visibleMedia: object, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const rows = await prisma.shortsWatch.findMany({
    where: { userId, day: { gte: dayKey(start), lte: dayKey(now) }, media: visibleMedia },
    select: { mediaId: true, sec: true, day: true },
    orderBy: [{ day: "desc" }, { mediaId: "asc" }],
  });
  return {
    rows,
    count: new Set(rows.map(r => r.mediaId)).size,
    minutes: Math.round(rows.reduce((sum, r) => sum + r.sec, 0) / 60),
  };
}
