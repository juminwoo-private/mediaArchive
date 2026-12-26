import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { PUBLIC_MEDIA_DIR, resolveMediaPath, SUBTITLE_FILE } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { SessionUser } from "@/lib/api-auth";
import { probeFileSystem } from "@/lib/media-storage";
import { validateExternalMediaUrl } from "@/lib/url-safety";
import { checkMissingShare, inspectFileSystem, type FileSystemResult } from "@/lib/filesystem-probe";
import { networkShareRoot } from "@/lib/media-file-state";

const within = (root: string, value: string) => {
  const rel = path.relative(root, value);
  return rel === "" || (!rel.startsWith(".." + path.sep) && rel !== ".." && !path.isAbsolute(rel));
};
const canonical = (value: string) => fs.realpathSync(value);
async function configuredMediaRoots() {
  const setting = await prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } });
  return [...new Set([PUBLIC_MEDIA_DIR, setting?.value?.trim(), ...(process.env.MEDIA_ARCHIVE_ALLOWED_MEDIA_ROOTS || "").split(";")]
    .filter((v): v is string => Boolean(v?.trim())).map(v => path.resolve(v.trim())))];
}

const ROOT_REALPATH_TTL_MS = 15_000;
const ROOT_CACHE_MAX_ENTRIES = 64;
const rootRealpathCache = new Map<string, { value: string; at: number }>();
const rootRealpathPending = new Map<string, Promise<FileSystemResult<string>>>();

export function invalidateAllowedMediaRootsCache() {
  rootRealpathCache.clear();
}

async function resolveRoot(root: string): Promise<FileSystemResult<string>> {
  const key = process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root);
  const cached = rootRealpathCache.get(key);
  if (cached && Date.now() - cached.at < ROOT_REALPATH_TTL_MS) return { kind: "ok", value: cached.value };

  const pending = rootRealpathPending.get(key);
  if (pending) return pending;

  const work = inspectFileSystem(fs.promises.realpath(root), root, probeFileSystem)
    .then(result => {
      if (result.kind === "ok") {
        rootRealpathCache.delete(key);
        rootRealpathCache.set(key, { value: result.value, at: Date.now() });
        while (rootRealpathCache.size > ROOT_CACHE_MAX_ENTRIES) {
          const oldest = rootRealpathCache.keys().next().value;
          if (oldest === undefined) break;
          rootRealpathCache.delete(oldest);
        }
      }
      return result;
    })
    .finally(() => {
      rootRealpathPending.delete(key);
    });
  rootRealpathPending.set(key, work);
  return work;
}

async function resolveRoots(configured: string[]) {
  const results = await Promise.all(configured.map(resolveRoot));
  const roots = [...new Set(results.flatMap(result => result.kind === "ok" ? [result.value] : []))];
  return { roots, temporary: results.some(result => result.kind === "unavailable") };
}

export async function allowedMediaRoots() {
  return (await resolveRoots(await configuredMediaRoots())).roots;
}

/** 파일을 읽기 전에 설정한 폴더 경계와 심볼릭 링크가 해석된 경계를 모두 확인한다. */
export async function existingMediaPathResolver() {
  const resolve = await inspectAllowedMediaPath();
  return async (value: string) => {
    const result = await resolve(value);
    return result.kind === "available" ? result.path : null;
  };
}

type AllowedPathResult =
  | { kind: "available"; path: string }
  | { kind: "missing" }
  | { kind: "unavailable"; temporary?: true };

async function pathFailure(result: Exclude<FileSystemResult<string>, { kind: "ok" }>, target: string): Promise<AllowedPathResult> {
  if (result.kind === "missing") {
    // Windows SMB can report an unreachable share as ENOENT. Check its root only
    // after the target's lexical or canonical boundary has been accepted.
    const share = /^[\\/]{2}[^\\/]/.test(target) ? networkShareRoot(target) : null;
    const checked = await checkMissingShare(result, share, fs.promises.stat, probeFileSystem);
    if (checked.kind === "missing") return { kind: "missing" };
    if (checked.kind === "unavailable") return { kind: "unavailable", temporary: true };
    return { kind: "unavailable" };
  }
  if (result.kind === "unavailable") return { kind: "unavailable", temporary: true };
  return { kind: "unavailable" };
}

export async function inspectAllowedMediaPath() {
  const configured = await configuredMediaRoots();
  let allResolvedRootsPromise: ReturnType<typeof resolveRoots> | null = null;
  const getAllResolvedRoots = () => (allResolvedRootsPromise ??= resolveRoots(configured));

  return async (value: string): Promise<AllowedPathResult> => {
    const full = resolveMediaPath(value);
    if (!path.isAbsolute(full)) return { kind: "unavailable" };

    const candidateRoots = configured.filter(root => within(root, full));
    const otherRoots = configured.filter(root => !within(root, full));
    const resolveTarget = () => inspectFileSystem(fs.promises.realpath(full), full, probeFileSystem);

    if (candidateRoots.length > 0) {
      const [resolved, candidates] = await Promise.all([resolveTarget(), resolveRoots(candidateRoots)]);
      if (resolved.kind === "ok") {
        if (candidates.roots.some(root => within(root, resolved.value))) {
          return { kind: "available", path: resolved.value };
        }
        if (otherRoots.length > 0) {
          const others = await resolveRoots(otherRoots);
          if (others.roots.some(root => within(root, resolved.value))) {
            return { kind: "available", path: resolved.value };
          }
        }
        // A resolved target outside known boundaries must stay unavailable even if an unrelated NAS fails.
        if (candidates.roots.length === 0 && candidates.temporary) return { kind: "unavailable", temporary: true };
        return { kind: "unavailable" };
      }
      if (resolved.kind === "missing" && candidates.roots.length === 0 && candidates.temporary) {
        return { kind: "unavailable", temporary: true };
      }
      return pathFailure(resolved, full);
    }

    // 입력 경로가 설정된 별칭(예: 드라이브 문자/심볼릭 링크) 하위에 있을 때만 전체 루트를 해석한다.
    const { roots } = await getAllResolvedRoots();
    if (!roots.some(root => within(root, full))) return { kind: "unavailable" };
    const resolved = await resolveTarget();
    if (resolved.kind === "ok") {
      return roots.some(root => within(root, resolved.value))
        ? { kind: "available", path: resolved.value } : { kind: "unavailable" };
    }
    return pathFailure(resolved, full);
  };
}
export function canonicalMediaPath(value: string, allowMissing = false): string {
  const full = path.resolve(resolveMediaPath(value));
  if (fs.existsSync(full)) return canonical(full);
  if (!allowMissing) return canonical(full);
  const parent = path.dirname(full);
  if (parent === full) throw new Error("파일 경로를 확인하세요");
  return path.join(canonicalMediaPath(parent, true), path.basename(full));
}
export async function isAllowedMediaPath(value: string, allowMissing = false, roots?: readonly string[]) {
  try { const full = canonicalMediaPath(value, allowMissing); return (roots ?? await allowedMediaRoots()).some(root => within(root, full)); }
  catch { return false; }
}

/** 파일 탐색과 가져오기가 같은 숨김·휴지통 규칙을 사용한다. 경로 별칭도 정규화한다. */
export async function visibleLocalMediaFile(user: SessionUser) {
  const excluded = await prisma.media.findMany({ where: { NOT: visibleMediaWhere(user) }, select: { filePath: true, thumbnailPath: true } });
  const normalize = (value: string) => {
    try { return canonicalMediaPath(value, true).toLowerCase(); }
    catch { return path.resolve(resolveMediaPath(value)).toLowerCase(); }
  };
  const blockedPaths = new Set(excluded.flatMap(media => [media.filePath, media.thumbnailPath].filter((value): value is string => !!value && !/^https?:/i.test(value)).map(normalize)));
  const blockedStems = excluded.map(media => { const value = normalize(media.filePath); return value.slice(0, -path.extname(value).length); });
  return (file: string) => {
    const value = normalize(file);
    return !blockedPaths.has(value) && !(SUBTITLE_FILE.test(value) && blockedStems.some(stem => value.startsWith(stem + ".")));
  };
}
export async function validateMediaFilePath(value: unknown, thumbnail = false) {
  if (thumbnail && (value === null || (typeof value === "string" && !value.trim()))) return null;
  if (typeof value !== "string" || !value.trim()) return thumbnail ? "올바른 썸네일 경로를 입력하세요" : "영상 파일 경로를 입력하세요";
  if (thumbnail && /^https?:\/\//i.test(value.trim())) {
    const check = validateExternalMediaUrl(value);
    return check.ok ? null : check.error;
  }
  if (!await isAllowedMediaPath(value)) return "설정한 미디어 폴더 안의 파일만 선택할 수 있습니다";
  const full = resolveMediaPath(value);
  if (!fs.statSync(full).isFile()) return "파일을 선택하세요";
  const extensions = thumbnail ? /\.(jpg|jpeg|png|webp|gif)$/i : /\.(mp4|mkv|webm|mov|m4v|avi|mp3|m4a|opus|ogg|wav)$/i;
  return extensions.test(value) ? null : "지원하지 않는 파일 형식입니다";
}
