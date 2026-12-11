// 영상 저장 폴더(NAS 등 네트워크 폴더 포함) 연결 확인 (서버 전용)
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { PUBLIC_MEDIA_DIR } from "@/lib/media-files";

const PROBE_TIMEOUT_MS = 3000;
// 폴더에 처음 쓸 때는 네트워크 연결을 새로 맺느라 느릴 수 있다 (설정 저장 때만 씀)
const WRITE_TIMEOUT_MS = 10_000;
const CACHE_MS = 20_000;
const reachableCache = new Map<string, { ok: boolean; at: number }>();

export const STORAGE_OFFLINE_MESSAGE = "저장 폴더(NAS)에 연결할 수 없습니다.";
export const STORAGE_OFFLINE_HINT = "NAS가 켜져 있고 네트워크에 연결됐는지 확인하세요";

export class StorageUnavailableError extends Error {
  constructor(public readonly dir: string) {
    super(`저장 폴더에 연결할 수 없습니다: ${dir} — ${STORAGE_OFFLINE_HINT}`);
    this.name = "StorageUnavailableError";
  }
}

function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * 폴더에 닿는지 확인한다. 끊긴 네트워크 경로에 동기 fs 호출(existsSync 등)을 하면 수십 초 동안 서버 전체가 멈추므로,
 * 비동기로 짧게 확인하고 결과를 잠시 기억해 여러 요청이 매번 기다리지 않게 한다.
 */
export async function isFolderReachable(dir: string): Promise<boolean> {
  const key = path.resolve(dir).toLowerCase();
  const hit = reachableCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ok;
  const ok = await withTimeout(fs.promises.stat(dir).then(stat => stat.isDirectory(), () => false), PROBE_TIMEOUT_MS, false);
  reachableCache.set(key, { ok, at: Date.now() });
  return ok;
}

/** 파일이 있는지 짧게 확인한다 (끊긴 NAS에서 오래 멈추지 않게) */
export const fileExistsSoon = (file: string) =>
  withTimeout(fs.promises.access(file).then(() => true, () => false), PROBE_TIMEOUT_MS, false);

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

/** 받을 폴더가 네트워크 폴더인데 닿지 않으면 그 이유, 괜찮으면 null (로컬 폴더는 없으면 다운로드가 만든다) */
export async function downloadStorageProblem(): Promise<string | null> {
  const dir = await downloadDirectory();
  if (!isNetworkPath(dir) || await isFolderReachable(dir)) return null;
  return new StorageUnavailableError(dir).message;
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
    return `폴더를 확인하지 못했습니다 (${error.code ?? error.message}).`;
  }), WRITE_TIMEOUT_MS, `폴더에 연결할 수 없습니다. ${STORAGE_OFFLINE_HINT}.`);
  reachableCache.delete(path.resolve(dir).toLowerCase());
  return result;
}
