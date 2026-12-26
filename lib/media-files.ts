// 영상·썸네일·자막 파일 경로 처리 (서버 전용)
import fs from "fs";
import os from "os";
import path from "path";
import { databasePath, mediaDirectory } from "@/lib/runtime-paths";
import { inspectFileSystem, type FileSystemResult } from "@/lib/filesystem-probe";

export const PUBLIC_MEDIA_DIR = mediaDirectory();

/** DB에 저장된 경로("/media/파일" 또는 절대 경로)를 실제 파일 경로로 바꾼다 */
export function resolveMediaPath(storedPath: string): string {
  return storedPath.startsWith("/media/")
    ? path.join(/* turbopackIgnore: true */ PUBLIC_MEDIA_DIR, storedPath.slice("/media/".length))
    : storedPath;
}

export const SUBTITLE_FILE = /\.([a-z]{2,3}(?:[-_][\w-]+)?)\.vtt$/i;

const LANGUAGE_LABELS: Record<string, string> = { ko: "한국어", en: "영어", ja: "일본어", zh: "중국어" };

export interface SubtitleFile {
  lang: string;
  label: string;
  fullPath: string;
}

const SUBTITLE_DIR_CACHE_TTL_MS = 15_000;
const SUBTITLE_DIR_CACHE_MAX_ENTRIES = 64;
const subtitleDirCache = new Map<string, { entries: string[]; at: number }>();
const subtitleDirPending = new Map<string, Promise<FileSystemResult<string[]>>>();

/** 자막 파일이 새로 생성·삭제된 폴더의 디렉터리 목록 캐시를 즉시 비운다 */
export function invalidateSubtitleDirCache(videoOrDirPath: string) {
  if (!videoOrDirPath) return;
  const full = resolveMediaPath(videoOrDirPath);
  const toKey = (dir: string) => (process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir));
  subtitleDirCache.delete(toKey(full));
  subtitleDirCache.delete(toKey(path.dirname(full)));
}

function matchSubtitleEntries(dir: string, base: string, entries: string[]): SubtitleFile[] {
  const prefix = `${process.platform === "win32" ? base.toLowerCase() : base}.`;
  return entries
    .filter(name => (process.platform === "win32" ? name.toLowerCase() : name).startsWith(prefix) && name.slice(base.length).match(SUBTITLE_FILE)?.index === 0)
    .map(name => {
      const lang = name.slice(base.length + 1, -".vtt".length);
      const baseLang = lang.split(/[-_]/)[0].toLowerCase();
      // 자동 번역 자막(ko-auto)·받아쓰기 원문(ja-auto 등)은 lib/auto-subtitles.ts가 만든다
      const auto = lang.toLowerCase().endsWith("-auto") ? (baseLang === "ko" ? " (자동 번역)" : " (자동 받아쓰기)") : "";
      const imported = lang.match(/^und-import(\d+)$/i);
      return { lang, label: imported ? `불러온 자막 ${imported[1]}` : (LANGUAGE_LABELS[baseLang] ?? lang) + auto, fullPath: path.join(/* turbopackIgnore: true */ dir, name) };
    });
}

async function readSubtitleDirEntries(dir: string): Promise<FileSystemResult<string[]>> {
  const key = process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir);
  const cached = subtitleDirCache.get(key);
  if (cached && Date.now() - cached.at < SUBTITLE_DIR_CACHE_TTL_MS) return { kind: "ok", value: cached.entries };

  const pending = subtitleDirPending.get(key);
  if (pending) return pending;

  const work = inspectFileSystem(fs.promises.readdir(/* turbopackIgnore: true */ dir), dir)
    .then(result => {
      if (result.kind === "ok") {
        subtitleDirCache.delete(key);
        subtitleDirCache.set(key, { entries: result.value, at: Date.now() });
        while (subtitleDirCache.size > SUBTITLE_DIR_CACHE_MAX_ENTRIES) {
          const oldest = subtitleDirCache.keys().next().value;
          if (oldest === undefined) break;
          subtitleDirCache.delete(oldest);
        }
      }
      return result;
    })
    .finally(() => {
      subtitleDirPending.delete(key);
    });
  subtitleDirPending.set(key, work);
  return work;
}

/** 영상 파일과 같은 이름으로 저장된 자막(`영상이름.ko.vtt`)을 찾는다 */
export function findSubtitleFiles(videoPath: string, directoryEntries?: Map<string, string[]>): SubtitleFile[] {
  if (!videoPath.trim()) return [];
  const fullPath = resolveMediaPath(videoPath);
  const dir = path.dirname(fullPath);
  const base = path.basename(fullPath, path.extname(fullPath));
  let entries = directoryEntries?.get(dir);
  if (!entries) {
    entries = fs.existsSync(/* turbopackIgnore: true */ dir) ? fs.readdirSync(/* turbopackIgnore: true */ dir) : [];
    directoryEntries?.set(dir, entries);
  }
  return matchSubtitleEntries(dir, base, entries);
}

/** 비동기 + 짧은 디렉터리 캐시로 자막 파일을 찾는다 (NAS 동기 I/O 차단 방지) */
export async function findSubtitleFilesAsync(videoPath: string): Promise<SubtitleFile[]> {
  const result = await inspectSubtitleFiles(videoPath);
  return result.kind === "ok" ? result.value : [];
}

/** 스트림에서 디렉터리 목록 조회 실패와 자막 누락을 구분한다. */
export async function inspectSubtitleFiles(videoPath: string): Promise<FileSystemResult<SubtitleFile[]>> {
  if (!videoPath.trim()) return { kind: "ok", value: [] };
  const fullPath = resolveMediaPath(videoPath);
  const dir = path.dirname(fullPath);
  const base = path.basename(fullPath, path.extname(fullPath));
  const result = await readSubtitleDirEntries(dir);
  return result.kind === "ok" ? { kind: "ok", value: matchSubtitleEntries(dir, base, result.value) } : result;
}

function removeFile(fullPath: string) {
  if (fs.existsSync(/* turbopackIgnore: true */ fullPath)) {
    try { fs.unlinkSync(/* turbopackIgnore: true */ fullPath); } catch {}
  }
}

/** 탐색 막대 썸네일 미리보기 이미지 (영상과 같은 폴더에 `영상이름.preview.jpg`) */
export function previewImagePath(videoPath: string): string {
  const fullPath = resolveMediaPath(videoPath);
  return path.join(/* turbopackIgnore: true */ path.dirname(fullPath), `${path.basename(fullPath, path.extname(fullPath))}.preview.jpg`);
}

/** 가벼운 H.264 사본 높이. 720p는 밖에서 볼 때, 480p는 720p도 끊길 때·데이터를 아낄 때 (lib/media-transcode.ts) */
export type LowQualityHeight = 720 | 480;
const LOW_QUALITY_HEIGHTS: readonly LowQualityHeight[] = [720, 480];
/** 사본 파일 이름 끝 (`영상이름.720p.mp4`·`영상이름.480p.mp4`·`영상이름.audio.m4a`, 만드는 중인 `.part-서버.mp4`도). 폴더에서 영상·음악을 찾을 때 사본은 뺀다 */
export const MEDIA_COPY_FILE = /\.((720|480)p(\.part(-[\w-]+)?)?\.mp4|audio(\.part(-[\w-]+)?)?\.m4a)$/i;

/**
 * 두 PC의 서버가 같은 NAS를 쓰면 같은 영상의 사본·미리보기를 동시에 만들 수 있다.
 * 임시 파일이 서로 덮어쓰지 않도록 PC 이름을 붙인다 (`영상이름.720p.part-PC이름.mp4`)
 */
const SERVER_TAG = os.hostname().replace(/[^\w-]/g, "_").slice(0, 40) || "server";
export function partPath(outPath: string): string {
  return outPath.replace(/(\.[^.\\/]+)$/, `.part-${SERVER_TAG}$1`);
}

/** 다 만든 임시 파일을 제 이름으로 바꾼다. 그사이 다른 서버가 먼저 만들었으면 그쪽에서 틀고 있을 수 있어 덮어쓰지 않고 내 것을 버린다 */
export function publishPart(tempPath: string, outPath: string) {
  if (fs.existsSync(outPath)) fs.rmSync(tempPath, { force: true });
  else fs.renameSync(tempPath, outPath);
}

/** 사본 위치: 영상과 같은 폴더의 `영상이름.720p.mp4` / `영상이름.480p.mp4` */
export function lowQualityPath(videoPath: string, height: LowQualityHeight = 720): string {
  const fullPath = resolveMediaPath(videoPath);
  return path.join(/* turbopackIgnore: true */ path.dirname(fullPath), `${path.basename(fullPath, path.extname(fullPath))}.${height}p.mp4`);
}

/** 음성만 듣기용 소리 파일: 영상과 같은 폴더의 `영상이름.audio.m4a` (lib/media-transcode.ts) */
export function audioOnlyPath(videoPath: string): string {
  const fullPath = resolveMediaPath(videoPath);
  return path.join(/* turbopackIgnore: true */ path.dirname(fullPath), `${path.basename(fullPath, path.extname(fullPath))}.audio.m4a`);
}

/** 영상에서 만들어 둔 사본 전부 (720p·480p·소리 파일). 영상을 지우거나 링크로 바꿀 때·용량을 셀 때 함께 다룬다 */
export function mediaCopyPaths(videoPath: string): string[] {
  return [...LOW_QUALITY_HEIGHTS.map(height => lowQualityPath(videoPath, height)), audioOnlyPath(videoPath)];
}

/** 다른 PC의 서버와 같이 쓸 때 영상 옆에 남기는 정보 파일 `영상이름.info.json` (인물·태그·메모·시크릿, lib/media-info-file.ts) */
export function mediaInfoPath(videoPath: string): string {
  const fullPath = resolveMediaPath(videoPath);
  return path.join(/* turbopackIgnore: true */ path.dirname(fullPath), `${path.basename(fullPath, path.extname(fullPath))}.info.json`);
}

/** 자동 번역 자막의 진행 상태 (영상과 같은 폴더에 `영상이름.auto-subtitles.json`, lib/auto-subtitles.ts) */
export function autoSubtitleStatePath(videoPath: string): string {
  const fullPath = resolveMediaPath(videoPath);
  return path.join(/* turbopackIgnore: true */ path.dirname(fullPath), `${path.basename(fullPath, path.extname(fullPath))}.auto-subtitles.json`);
}

/** 자동 번역 자막을 쓸 경로 (`영상이름.{lang}-auto.vtt`) */
export function autoSubtitlePath(videoPath: string, lang: string): string {
  const fullPath = resolveMediaPath(videoPath);
  return path.join(/* turbopackIgnore: true */ path.dirname(fullPath), `${path.basename(fullPath, path.extname(fullPath))}.${lang}-auto.vtt`);
}

export const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".opus", ".ogg"]);

/** 영상에서 만들어 둔 파일(탐색 미리보기·720p·480p·소리 사본·자동 번역 자막)을 지운다. 다시 받으면 시간이 맞지 않으므로 새 영상 기준으로 다시 만든다 */
export function deleteDerivedFiles(videoPath: string) {
  removeFile(previewImagePath(videoPath));
  for (const copy of mediaCopyPaths(videoPath)) removeFile(copy);
  removeFile(autoSubtitleStatePath(videoPath));
  for (const sub of findSubtitleFiles(videoPath)) if (sub.lang.toLowerCase().endsWith("-auto")) removeFile(sub.fullPath);
  invalidateSubtitleDirCache(videoPath);
}

/** 영상 파일, 로컬 썸네일, 같은 이름의 자막·미리보기·720p·480p·소리 사본·정보 파일을 지운다 */
export function mediaDeletionPaths(media: { filePath: string | null; thumbnailPath: string | null }, directoryEntries?: Map<string, string[]>) {
  const files: string[] = [];
  if (media.filePath) files.push(resolveMediaPath(media.filePath), previewImagePath(media.filePath), ...mediaCopyPaths(media.filePath), autoSubtitleStatePath(media.filePath), mediaInfoPath(media.filePath), ...findSubtitleFiles(media.filePath, directoryEntries).map(sub => sub.fullPath));
  if (media.thumbnailPath && !/^https?:/i.test(media.thumbnailPath)) files.push(resolveMediaPath(media.thumbnailPath));
  return [...new Set(files)];
}

export function deleteMediaFiles(media: { filePath: string | null; thumbnailPath: string | null }) {
  if (media.filePath) {
    for (const sub of findSubtitleFiles(media.filePath)) removeFile(sub.fullPath);
    deleteDerivedFiles(media.filePath);
    removeFile(mediaInfoPath(media.filePath));
    removeFile(resolveMediaPath(media.filePath));
    invalidateSubtitleDirCache(media.filePath);
  }
  if (media.thumbnailPath && !media.thumbnailPath.startsWith("http")) {
    removeFile(resolveMediaPath(media.thumbnailPath));
  }
}

/** 인물 프로필 사진 폴더와 DB에 저장할 경로 ("/media/persons/파일") */
const PERSON_IMAGE_DIR = path.join(/* turbopackIgnore: true */ PUBLIC_MEDIA_DIR, "persons");
const personImageStoredPath = (fileName: string) => `/media/persons/${fileName}`;

export const MAX_PERSON_IMAGE_BYTES = 5 * 1024 * 1024;

// 파일 앞부분(매직 넘버)으로 형식을 확인한다. 확장자·Content-Type은 믿지 않는다
export const PERSON_IMAGE_FORMATS = [
  { ext: ".jpg", type: "image/jpeg", test: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: ".png", type: "image/png", test: (b: Buffer) => b.subarray(0, 4).toString("hex") === "89504e47" },
  { ext: ".webp", type: "image/webp", test: (b: Buffer) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" },
];

/** 사진 파일을 저장하고 DB에 넣을 경로를 돌려준다. JPG·PNG·WebP가 아니면 null (직접 올리기·나무위키 가져오기 공용) */
export function writePersonImage(personId: string, bytes: Buffer): string | null {
  const format = PERSON_IMAGE_FORMATS.find(f => f.test(bytes));
  if (!format) return null;
  // 바꿀 때마다 파일 이름이 달라 옛 사진이 캐시에 남지 않는다
  const fileName = `${personId}-${Date.now()}${format.ext}`;
  fs.mkdirSync(/* turbopackIgnore: true */ PERSON_IMAGE_DIR, { recursive: true });
  fs.writeFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ PERSON_IMAGE_DIR, fileName), bytes);
  return personImageStoredPath(fileName);
}

/** 인물 프로필 사진 파일을 지운다 (인물 삭제·합치기·사진 교체) */
export function deletePersonImage(profileImage: string | null | undefined) {
  if (profileImage) removeFile(resolveMediaPath(profileImage));
}

/** SQLite 파일 경로 (DATABASE_URL="file:./dev.db"는 prisma 폴더 기준 상대 경로) */
export function resolveDatabasePath(): string | null {
  return databasePath();
}
