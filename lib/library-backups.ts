import { inspectDatabase } from "@/scripts/restore-library.cjs";
import { observeWork } from "@/lib/background-work";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { backupDirectory } from "@/lib/runtime-paths";

export function createLibraryBackup() {
  return observeWork("database:backup", "DB 백업 및 무결성 검사", writeVerifiedSnapshot);
}

async function writeVerifiedSnapshot() {
  const dir = backupDirectory(); fs.mkdirSync(dir, { recursive: true });
  const name = `library-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.db`;
  const file = path.join(/* turbopackIgnore: true */ dir, name);
  // SQLite API로 스냅샷을 생성하므로 실행 중 쓰기와 WAL 내용도 일관되게 포함된다.
  const staging = file + ".partial";
  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${staging.replaceAll("\\", "/").replaceAll("'", "''")}'`);
    // Publish only a snapshot that passes the same validation used by restore.
    await inspectDatabase(staging);
    await fs.promises.rename(staging, file);
  } catch (error) {
    await fs.promises.unlink(staging).catch(() => {});
    throw error;
  }
  return { file, name, createdAt: new Date().toISOString(), bytes: fs.statSync(/* turbopackIgnore: true */ file).size };
}

export function listLibraryBackups() {
  const dir = backupDirectory(); if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(/* turbopackIgnore: true */ dir).filter(name => /^(library-[\w.-]+|before-first-start)\.db$/.test(name)).map(name => {
    const stat = fs.statSync(/* turbopackIgnore: true */ path.join(dir, name)); return { name, bytes: stat.size, createdAt: stat.mtime.toISOString() };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 백업은 최근 이만큼만 남긴다. 처음 시작 전 백업(before-first-start.db)은 이름이 달라 지우지 않는다 */
export const KEEP_BACKUPS = 14;

/** 이름 속 시각(library-YYYY-MM-DDTHH-mm-...) 순으로 최근 keep개를 뺀 나머지 백업 이름 */
export function backupsToPrune(names: string[], keep = KEEP_BACKUPS) {
  if (!Number.isSafeInteger(keep) || keep < 1) return [];
  return names.filter(name => /^library-\d{4}-\d\d-\d\dT[\d-]+Z-[a-f\d]{8}\.db$/i.test(name)).sort().reverse().slice(keep);
}

export function pruneLibraryBackups(keep = KEEP_BACKUPS) {
  const dir = backupDirectory(); if (!fs.existsSync(dir)) return [];
  const old = backupsToPrune(fs.readdirSync(/* turbopackIgnore: true */ dir), keep);
  for (const name of old) fs.rmSync(path.join(dir, name), { force: true });
  return old;
}

const host = globalThis as unknown as { __archiveBackupTimer?: ReturnType<typeof setInterval> };
export function startAutomaticBackups() {
  if (host.__archiveBackupTimer) return;
  const check = async () => {
    const latest = listLibraryBackups().find(entry => /^library-\d{4}-/.test(entry.name));
    if (!latest || Date.now() - Date.parse(latest.createdAt) >= 24 * 60 * 60_000) {
      await createLibraryBackup();
      // Keep existing recovery points if verification fails.
      pruneLibraryBackups();
    }
  };
  host.__archiveBackupTimer = setInterval(() => void check().catch(error => console.error("자동 DB 백업 실패:", error instanceof Error ? error.message : error)), 60 * 60_000);
  host.__archiveBackupTimer.unref();
  void check().catch(error => console.error("시작 DB 백업 실패:", error instanceof Error ? error.message : error));
}
