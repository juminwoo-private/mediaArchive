import fs from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { PUBLIC_MEDIA_DIR, resolveMediaPath, SUBTITLE_FILE } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { SessionUser } from "@/lib/api-auth";

const within = (root: string, value: string) => {
  const rel = path.relative(root, value);
  return rel === "" || (!rel.startsWith(".." + path.sep) && rel !== ".." && !path.isAbsolute(rel));
};
const canonical = (value: string) => fs.realpathSync(value);
export async function allowedMediaRoots() {
  const setting = await prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } });
  return [...new Set([PUBLIC_MEDIA_DIR, setting?.value?.trim(), ...(process.env.MEDIA_ARCHIVE_ALLOWED_MEDIA_ROOTS || "").split(";")]
    .filter((v): v is string => Boolean(v?.trim())).map(v => path.resolve(v)).filter(v => fs.existsSync(v)).map(canonical))];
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
  if (typeof value !== "string" || !value.trim()) return thumbnail ? null : "영상 파일 경로를 입력하세요";
  if (thumbnail && /^https?:\/\//i.test(value)) { try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) ? null : "허용되지 않은 썸네일 주소입니다"; } catch { return "잘못된 썸네일 주소입니다"; } }
  if (!await isAllowedMediaPath(value)) return "설정한 미디어 폴더 안의 파일만 선택할 수 있습니다";
  const full = resolveMediaPath(value);
  if (!fs.statSync(full).isFile()) return "파일을 선택하세요";
  const extensions = thumbnail ? /\.(jpg|jpeg|png|webp|gif)$/i : /\.(mp4|mkv|webm|mov|m4v|avi|mp3|m4a|opus|ogg|wav)$/i;
  return extensions.test(value) ? null : "지원하지 않는 파일 형식입니다";
}
