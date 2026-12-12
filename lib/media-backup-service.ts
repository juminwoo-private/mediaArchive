import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { PUBLIC_MEDIA_DIR } from "@/lib/media-files";
import { downloadDirectory, isNetworkPath, writableFolderProblem } from "@/lib/media-storage";
import { dataDirectory } from "@/lib/runtime-paths";
import { backupDirectoryEntry, backupMediaFiles, sharesSourceLocation, type FileBackupProgress } from "@/lib/media-file-backup";
import { sameBackupDisk } from "@/lib/backup-volume";

const CONFIG_KEY = "MEDIA_FILE_BACKUP_CONFIG";
const REPORT_KEY = "MEDIA_FILE_BACKUP_REPORT";
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

type Config = { id: string; destination: string };
type Report = {
  destination: string;
  lastAttempt: string;
  lastSuccess: string | null;
  progress: FileBackupProgress | null;
  error: string | null;
};
type BackupState = {
  running?: Promise<void>;
  timer?: ReturnType<typeof setInterval>;
  configuring?: boolean;
  progress?: FileBackupProgress;
};
const host = globalThis as typeof globalThis & { __mediaFileBackup?: BackupState };
const state = host.__mediaFileBackup ??= {};

export class BackupConfigurationError extends Error {}
export class BackupBusyError extends Error {}

const configFolder = ({ id, destination }: Config) => path.join(destination, `mediaArchive-files-${id}`);
async function settings() {
  const rows = await prisma.settings.findMany({ where: { key: { in: [CONFIG_KEY, REPORT_KEY] } } });
  function read<T>(key: string): T | null {
    const value = rows.find(row => row.key === key)?.value;
    return value ? JSON.parse(value) as T : null;
  }
  const config = read<Config>(CONFIG_KEY);
  const report = read<Report>(REPORT_KEY);
  return { config, report: report?.destination === config?.destination ? report : null };
}

const write = (key: string, data: Config | Report) => {
  const value = JSON.stringify(data);
  return prisma.settings.upsert({ where: { key }, create: { key, value }, update: { value } });
};

export async function getMediaBackupStatus() {
  const { config, report } = await settings();
  return {
    destination: config?.destination || "",
    backupFolder: config?.destination ? configFolder(config) : null,
    running: Boolean(state.running),
    progress: state.running ? state.progress ?? null : report?.progress ?? null,
    lastAttempt: report?.lastAttempt ?? null,
    lastSuccess: report?.lastSuccess ?? null,
    error: state.running ? null : report?.error ?? null,
  };
}

export type MediaBackupStatus = Awaited<ReturnType<typeof getMediaBackupStatus>>;

async function validateDestination(destination: string, folder: string) {
  const sourceRoots = new Set([await downloadDirectory(), PUBLIC_MEDIA_DIR,
    ...(process.env.MEDIA_ARCHIVE_ALLOWED_MEDIA_ROOTS ?? "").split(";").map(root => root.trim()).filter(Boolean)]);
  const protectedFolders = new Set([...sourceRoots, dataDirectory(), path.join(process.cwd(), "public")]);
  // 비교에는 입력 경로와 실제 경로를 모두 사용한다. 링크·별칭을 통한 겹침도 거른다.
  const realDestination = await fs.realpath(destination);
  const resolvedFolder = path.join(realDestination, path.basename(folder));
  const usesSameDisk = sameBackupDisk(realDestination);
  for (const source of protectedFolders) {
    if (sharesSourceLocation(folder, source) || sharesSourceLocation(resolvedFolder, source)) {
      throw new BackupConfigurationError("원본 저장 위치와 다른 디스크나 NAS의 폴더를 선택해 주세요.");
    }
    // 오프라인인 UNC 원본은 공유 주소만 비교한다.
    if (isNetworkPath(source)) continue;
    const realSource = await fs.realpath(source).catch(() => null);
    const actualSource = realSource ?? source;
    if (sharesSourceLocation(resolvedFolder, actualSource) || (sourceRoots.has(source) && await usesSameDisk(actualSource))) {
      throw new BackupConfigurationError("원본 저장 위치와 다른 디스크나 NAS의 폴더를 선택해 주세요.");
    }
  }
  return usesSameDisk;
}

export async function configureMediaBackup(destination: string) {
  if (state.running || state.configuring) throw new BackupBusyError("현재 백업 작업이 끝난 뒤 설정을 변경해 주세요.");
  state.configuring = true;
  try {
    const existing = (await settings()).config;
    const config = { id: existing?.id ?? randomUUID().slice(0, 12), destination: destination ? path.normalize(destination) : "" };
    if (config.destination) {
      if (!path.isAbsolute(config.destination) || (process.platform === "win32" && path.parse(config.destination).root.length === 1)) {
        throw new BackupConfigurationError("백업 폴더의 절대 경로를 입력해 주세요.");
      }
      const problem = await writableFolderProblem(config.destination);
      if (problem) throw new BackupConfigurationError(problem);
      const folder = configFolder(config);
      await validateDestination(config.destination, folder);
      await backupDirectoryEntry(folder, true);
    }
    await write(CONFIG_KEY, config);
  } finally {
    state.configuring = false;
  }
}

async function runBackup(manual: boolean) {
  const { config, report } = await settings();
  if (!config?.destination) return;
  const now = Date.now();
  const interval = report?.error ? HOUR_MS : DAY_MS;
  if (!manual && report && now - Date.parse(report.lastAttempt) < interval) return;

  const result: Report = { destination: config.destination, lastAttempt: new Date(now).toISOString(), lastSuccess: report?.lastSuccess ?? null, progress: null, error: null };
  try {
    const folder = configFolder(config);
    const usesSameDisk = await validateDestination(config.destination, folder);
    result.progress = await backupMediaFiles(folder, progress => { state.progress = progress; }, usesSameDisk);
    if (!result.progress.failed && !result.progress.unreadableFolders) result.lastSuccess = new Date().toISOString();
    else result.error = "일부 파일을 백업하지 못했습니다. 원본과 백업 저장소의 연결 및 남은 공간을 확인해 주세요.";
  } catch (error) {
    result.progress = state.progress ?? null;
    result.error = error instanceof BackupConfigurationError ? error.message
      : "백업 저장소에 기록하지 못했습니다. 폴더 연결, 쓰기 권한, 남은 공간을 확인해 주세요.";
    console.error("파일 백업 실패:", error instanceof Error ? error.message : error);
  }
  await write(REPORT_KEY, result);
}

export function startMediaBackup(manual = false) {
  if (state.running || state.configuring) return false;
  state.running = runBackup(manual)
    .catch(error => console.error("파일 백업 상태 저장 실패:", error instanceof Error ? error.message : error))
    .finally(() => { state.running = undefined; state.progress = undefined; });
  return true;
}

export function startAutomaticMediaBackups() {
  if (state.timer) return;
  state.timer = setInterval(() => startMediaBackup(), HOUR_MS);
  state.timer.unref();
  startMediaBackup();
}
