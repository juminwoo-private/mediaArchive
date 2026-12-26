// 영상 저장 폴더(NAS 등 네트워크 폴더 포함) 연결 확인 (서버 전용)
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";
import { PUBLIC_MEDIA_DIR } from "@/lib/media-files";
import { formatFileSize } from "@/lib/format-file-size";

import { PROBE_TIMEOUT_MS, withTimeout } from "@/lib/filesystem-probe";
export { probeFileSystem, probeListing } from "@/lib/filesystem-probe";
// 폴더에 처음 쓸 때는 네트워크 연결을 새로 맺느라 느릴 수 있다 (설정 저장 때만 씀)
const WRITE_TIMEOUT_MS = 10_000;
const CACHE_MS = 20_000;
const CACHE_MAX_ENTRIES = 128;
const globalStorage = globalThis as typeof globalThis & {
  __mediaStorageCaches?: {
    reachableCache: Map<string, { ok: boolean; at: number }>;
    reachablePending?: Map<string, Promise<boolean>>;
    statusCache: Map<string, { value: DownloadStorageStatus; at: number }>;
    statusPending: Map<string, Promise<DownloadStorageStatus>>;
  };
};
const storageCaches: NonNullable<typeof globalStorage.__mediaStorageCaches> = globalStorage.__mediaStorageCaches ??= {
  reachableCache: new Map(),
  statusCache: new Map(),
  statusPending: new Map(),
};
// 개발 서버가 코드를 다시 읽을 때 예전 모양의 캐시 객체가 남아 있을 수 있다
const reachablePending = storageCaches.reachablePending ??= new Map<string, Promise<boolean>>();
const { reachableCache, statusCache, statusPending } = storageCaches;
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > CACHE_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}
const execFileAsync = promisify(execFile);
const MIN_DOWNLOAD_FREE_BYTES = 1024 ** 3;

type DiskSpace = { freeBytes: number; totalBytes: number };
export type DownloadStorageStatus = { slow?: boolean; network: boolean; reachable: boolean | null; disk: DiskSpace | null; lowSpace: boolean };

// Windows statfs의 블록 수는 큰 SMB 볼륨에서 32비트 한도에 걸릴 수 있다.
const UNC_SPACE_COMMAND = Buffer.from(`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class MediaArchiveDiskSpace {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool GetDiskFreeSpaceEx(string path, out ulong free, out ulong total, out ulong totalFree);
}
'@
[UInt64]$free = 0
[UInt64]$total = 0
[UInt64]$totalFree = 0
if (![MediaArchiveDiskSpace]::GetDiskFreeSpaceEx($env:MEDIA_ARCHIVE_CAPACITY_PATH, [ref]$free, [ref]$total, [ref]$totalFree)) { exit 1 }
Write-Output "$free $total"
`, "utf16le").toString("base64");

export const STORAGE_OFFLINE_MESSAGE = "저장 폴더(NAS)에 연결할 수 없습니다.";
export const STORAGE_OFFLINE_HINT = "NAS가 켜져 있고 네트워크에 연결됐는지 확인하세요";

export class StorageUnavailableError extends Error {
  constructor(public readonly dir: string) {
    super(`저장 폴더에 연결할 수 없습니다: ${dir} — ${STORAGE_OFFLINE_HINT}`);
    this.name = "StorageUnavailableError";
  }
}

/**
 * 폴더에 닿는지 확인한다. 끊긴 네트워크 경로에 동기 fs 호출(existsSync 등)을 하면 수십 초 동안 서버 전체가 멈추므로,
 * 비동기로 짧게 확인하고 결과를 잠시 기억해 여러 요청이 매번 기다리지 않게 한다.
 */
export async function isFolderReachable(dir: string, fresh = false): Promise<boolean> {
  const key = path.resolve(dir).toLowerCase();
  const hit = !fresh ? reachableCache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ok;
  // 응답 없는 NAS 확인은 끝날 때까지(약 21초) 파일 작업 칸 하나를 붙잡으므로, 같은 폴더를 동시에 여러 번 확인하지 않는다
  const pending = reachablePending.get(key);
  if (pending) return pending;
  const work = withTimeout(fs.promises.stat(dir).then(stat => stat.isDirectory(), () => false), PROBE_TIMEOUT_MS, false)
    .then(ok => {
      setBoundedCache(reachableCache, key, { ok, at: Date.now() });
      return ok;
    })
    .finally(() => reachablePending.delete(key));
  reachablePending.set(key, work);
  return work;
}

/** NAS 같은 네트워크 공유 경로(\\NAS\media)인지. 끊기면 동기 fs 호출이 오래 멈추므로 이런 경로만 먼저 짧게 확인한다 */
export const isNetworkPath = (value: string) => /^[\\/]{2}[^\\/]/.test(value);

/** 새 영상을 받을 폴더. 설정이 비어 있으면 기본 폴더 */
export async function downloadDirectory(): Promise<string> {
  const setting = await prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } }).catch(error => {
    console.error("Error reading settings:", error);
    return null;
  });
  return setting?.value?.trim() || PUBLIC_MEDIA_DIR;
}

/** 설정 키: 다른 PC의 서버와 저장 폴더(NAS)를 같이 쓰는지 ("true"/"false") */
export const SHARED_STORAGE_KEY = "SHARED_STORAGE";

/**
 * 다른 PC의 서버와 저장 폴더를 같이 쓰는지. 목록(DB)은 서버마다 따로라 한쪽에서 지운 것을 다른 쪽은 모른다.
 * 켜져 있으면 영구 삭제·링크로 바꾸기·다시 받기가 파일을 지우지 않고 이 서버 목록에서만 뺀다
 */
export async function sharesStorage(): Promise<boolean> {
  const setting = await prisma.settings.findUnique({ where: { key: SHARED_STORAGE_KEY } });
  return setting?.value === "true";
}

async function diskSpace(dir: string, network: boolean): Promise<DiskSpace | null> {
  if (network && process.platform === "win32") {
    const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", UNC_SPACE_COMMAND], {
      env: { ...process.env, MEDIA_ARCHIVE_CAPACITY_PATH: dir.replace(/[\\/]+$/, "").replaceAll("/", "\\") + "\\" },
      windowsHide: true,
      timeout: PROBE_TIMEOUT_MS,
    });
    if (!/^\d+ \d+$/.test(stdout.trim())) return null;
    const [freeBytes, totalBytes] = stdout.trim().split(" ").map(Number);
    return { freeBytes, totalBytes };
  }

  // 신규 로컬 폴더는 내려받을 때 생성된다. 존재하는 가장 가까운 상위 폴더와 같은 디스크를 쓴다.
  let folder = path.resolve(dir);
  for (;;) {
    try {
      const stats = await fs.promises.statfs(folder);
      return { freeBytes: stats.bavail * stats.bsize, totalBytes: stats.blocks * stats.bsize };
    } catch (error) {
      const parent = path.dirname(folder);
      if (network || folder === parent || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      folder = parent;
    }
  }
}

export async function getDownloadStorageStatus(dir: string, fresh = false): Promise<DownloadStorageStatus> {
  const key = process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir);
  const pending = statusPending.get(key);
  if (pending) return pending;
  const cached = statusCache.get(key);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;

  const check = (async (): Promise<DownloadStorageStatus> => {
    const network = isNetworkPath(dir);
    const started = Date.now();
    if (network && !await isFolderReachable(dir, fresh)) return { network, reachable: false, disk: null, lowSpace: false };
    const measured = await withTimeout(diskSpace(dir, network).catch(() => null), PROBE_TIMEOUT_MS, null);
    const disk = measured && Number.isSafeInteger(measured.freeBytes) && Number.isSafeInteger(measured.totalBytes)
      && measured.freeBytes >= 0 && measured.totalBytes > 0 && measured.freeBytes <= measured.totalBytes ? measured : null;
    // 비-UNC 경로(매핑 드라이브 Z:\, 외장 디스크, Linux 마운트)도 statfs가 실패·타임아웃되면 오프라인(false)으로 판정한다
    const reachable = network ? true : disk !== null;
    return { ...(Date.now() - started >= 1500 && { slow: true }), network, reachable, disk, lowSpace: disk !== null && disk.freeBytes < MIN_DOWNLOAD_FREE_BYTES };
  })().then(value => {
    setBoundedCache(statusCache, key, { value, at: Date.now() });
    return value;
  }).finally(() => statusPending.delete(key));
  statusPending.set(key, check);
  return check;
}

export class InsufficientStorageError extends Error {
  constructor(public readonly dir: string, public readonly requiredBytes: number, freeBytes: number) {
    super(`저장 공간이 부족합니다. ${formatFileSize(freeBytes)} 남음 · ${formatFileSize(requiredBytes)} 필요`);
    this.name = "InsufficientStorageError";
  }
}

export class DownloadStorageFullError extends Error {
  constructor() {
    super("다운로드 중 저장 공간이 부족해졌습니다.");
    this.name = "DownloadStorageFullError";
  }
}

export function isStorageFullError(error: unknown) {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return code === "ENOSPC" || code === "EDQUOT" || /\bENOSPC\b|\bEDQUOT\b|\bErrno 28\b|\bWinError 112\b|No space left on device|Disk quota exceeded|not enough space on (?:the )?disk|disk is full|디스크에 공간이 부족|디스크 공간이 부족/i.test(message);
}

export async function assertDownloadStorage(dir: string, fileBytes = 0): Promise<void> {
  const { reachable, disk } = await getDownloadStorageStatus(dir, true);
  if (reachable === false) throw new StorageUnavailableError(dir);
  const requiredBytes = Math.max(MIN_DOWNLOAD_FREE_BYTES, fileBytes);
  if (disk && disk.freeBytes < requiredBytes) throw new InsufficientStorageError(dir, requiredBytes, disk.freeBytes);
}

/** 설정 저장 전 검사: 폴더가 있고 실제로 파일을 쓰고 지울 수 있으면 null, 아니면 이유 */
export async function writableFolderProblem(dir: string): Promise<string | null> {
  const probe = path.join(dir, `.write-test-${randomUUID()}`);
  const check = async (): Promise<string | null> => {
    const stat = await fs.promises.stat(dir);
    if (!stat.isDirectory()) return "폴더가 아닌 파일 경로입니다.";
    await fs.promises.writeFile(probe, "");
    await fs.promises.unlink(probe);
    return null;
  };
  const result = await withTimeout(check().catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "폴더가 없거나 연결할 수 없습니다.";
    if (error.code === "EACCES" || error.code === "EPERM") return "이 폴더에 파일을 쓸 권한이 없습니다.";
    // Windows는 NAS 로그인을 주소별로 저장한다. 로그인 실패(1326 등)는 Node에 대응하는 코드가 없어 UNKNOWN으로 온다
    if (error.code === "UNKNOWN" && isNetworkPath(dir)) {
      return `NAS(${dir.split(/[\\/]+/)[1]})에 로그인하지 못한 것 같습니다. 앱 서버를 실행하는 PC의 탐색기에서 이 폴더를 열고 '내 자격 증명 기억'을 체크해 로그인한 뒤 다시 시도하세요. NAS 주소가 바뀌면 새 주소로 다시 로그인해야 합니다. (UNKNOWN)`;
    }
    return `폴더를 확인하지 못했습니다 (${error.code ?? error.message}).`;
  }), WRITE_TIMEOUT_MS, `폴더에 연결할 수 없습니다. ${STORAGE_OFFLINE_HINT}.`);
  const normalizedKey = process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir);
  reachableCache.delete(path.resolve(dir).toLowerCase());
  statusCache.delete(normalizedKey);
  return result;
}
