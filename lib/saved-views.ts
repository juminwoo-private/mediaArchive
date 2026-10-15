import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { parseLibraryFilter, toLibraryQuery } from "@/lib/media-filter";
let ready: Promise<unknown> | undefined;
const ensure = () => ready ??= (async () => {
  await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "SavedLibraryView" (id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, query TEXT NOT NULL, updatedAt REAL NOT NULL, FOREIGN KEY(userId) REFERENCES "User"(id) ON DELETE CASCADE)');
  await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS "SavedLibraryView_userId_name_key" ON "SavedLibraryView"(userId,name)');
})();
export async function savedViews(userId: string) {
  await ensure(); return prisma.$queryRawUnsafe<{ id: string; name: string; query: string }[]>('SELECT id,name,query FROM "SavedLibraryView" WHERE userId=? ORDER BY updatedAt DESC LIMIT 50', userId);
}
export async function saveView(userId: string, name: unknown, query: unknown) {
  if (typeof name !== "string" || !name.trim() || name.length > 60 || typeof query !== "string" || query.length > 2000) throw new Error("목록 이름은 1~60자로 입력하세요");
  await ensure();
  const normalized = toLibraryQuery(parseLibraryFilter(Object.fromEntries(new URLSearchParams(query))));
  await prisma.$executeRawUnsafe('INSERT INTO "SavedLibraryView" (id,userId,name,query,updatedAt) VALUES (?,?,?,?,?) ON CONFLICT(userId,name) DO UPDATE SET query=excluded.query,updatedAt=excluded.updatedAt', randomUUID(), userId, name.trim(), normalized, Date.now());
  return savedViews(userId);
}
export async function removeView(userId: string, name: string) { await ensure(); await prisma.$executeRawUnsafe('DELETE FROM "SavedLibraryView" WHERE userId=? AND name=?', userId, name); return savedViews(userId); }
