import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { parseLibraryFilter, toLibraryQuery } from "@/lib/media-filter";
let ready: Promise<unknown> | undefined;
const ensure = () => ready ??= (async () => {
  await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "SavedLibraryView" (id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, query TEXT NOT NULL, updatedAt REAL NOT NULL, FOREIGN KEY(userId) REFERENCES "User"(id) ON DELETE CASCADE)');
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "SavedLibraryView_userId_name_key" ON "SavedLibraryView"(userId,name)');
})().catch(error => { ready = undefined; throw error; }); // 한 번 실패(예: DB 잠김)해도 다음 요청에서 다시 시도
export async function savedViews(userId: string) {
  await ensure(); return prisma.$queryRawUnsafe<{ id: string; name: string; query: string }[]>('SELECT id,name,query FROM "SavedLibraryView" WHERE userId=? ORDER BY updatedAt DESC LIMIT 50', userId);
}
export async function saveView(userId: string, name: unknown, query: unknown) {
  const normalized = normalizeView(name, query);
  await ensure();
  await prisma.$executeRawUnsafe('INSERT INTO "SavedLibraryView" (id,userId,name,query,updatedAt) VALUES (?,?,?,?,?) ON CONFLICT(userId,name) DO UPDATE SET query=excluded.query,updatedAt=excluded.updatedAt', randomUUID(), userId, normalized.name, normalized.query, Date.now());
  return savedViews(userId);
}
function normalizeView(name: unknown, query: unknown) {
  if (typeof name !== "string" || !name.trim() || name.length > 60) throw new Error("목록 이름은 1~60자로 입력하세요");
  if (typeof query !== "string" || query.length > 2000) throw new Error("저장 조건이 너무 깁니다. 인물 이름과 검색어를 줄여 주세요");
  return { name: name.trim(), query: toLibraryQuery(parseLibraryFilter(Object.fromEntries(new URLSearchParams(query)))) };
}
export async function updateView(userId: string, id: unknown, name: unknown, query: unknown) {
  if (typeof id !== "string" || !id || id.length > 100) throw new Error("수정할 목록을 선택하세요");
  const normalized = normalizeView(name, query);
  await ensure();
  try {
    const changed = await prisma.$executeRawUnsafe('UPDATE "SavedLibraryView" SET name=?,query=?,updatedAt=? WHERE id=? AND userId=?', normalized.name, normalized.query, Date.now(), id, userId);
    return changed ? savedViews(userId) : null;
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint/.test(error.message)) throw new Error("같은 이름의 스마트 재생목록이 있습니다. 다른 이름을 입력해 주세요");
    throw error;
  }
}
export async function removeView(userId: string, name: string) { await ensure(); await prisma.$executeRawUnsafe('DELETE FROM "SavedLibraryView" WHERE userId=? AND name=?', userId, name); return savedViews(userId); }
