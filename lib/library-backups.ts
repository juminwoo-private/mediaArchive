import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { backupDirectory } from "@/lib/runtime-paths";

export async function createLibraryBackup() {
  const dir = backupDirectory(); fs.mkdirSync(dir, { recursive: true });
  const name = `library-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.db`;
  const file = path.join(dir, name);
  // SQLite API로 스냅샷을 생성하므로 실행 중 쓰기와 WAL 내용도 일관되게 포함된다.
  await prisma.$executeRawUnsafe(`VACUUM INTO '${file.replaceAll("\\", "/").replaceAll("'", "''")}'`);
  return { file, name, createdAt: new Date().toISOString(), bytes: fs.statSync(file).size };
}

export function listLibraryBackups() {
  const dir = backupDirectory(); if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => /^(library-[\w.-]+|before-first-start)\.db$/.test(name)).map(name => {
    const stat = fs.statSync(path.join(dir, name)); return { name, bytes: stat.size, createdAt: stat.mtime.toISOString() };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const host = globalThis as unknown as { __archiveBackupTimer?: ReturnType<typeof setInterval> };
export function startAutomaticBackups() {
  if (host.__archiveBackupTimer) return;
  const check = async () => {
    const latest = listLibraryBackups()[0];
    if (!latest || Date.now() - new Date(latest.createdAt).getTime() > 24 * 60 * 60_000) await createLibraryBackup();
  };
  host.__archiveBackupTimer = setInterval(() => void check().catch(error => console.error("자동 DB 백업 실패:", error instanceof Error ? error.message : error)), 60 * 60_000);
  host.__archiveBackupTimer.unref();
  void check().catch(error => console.error("시작 DB 백업 실패:", error instanceof Error ? error.message : error));
}
