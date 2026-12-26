import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { fileResponseStream } from "@/lib/file-response-stream";
import { readImportedSubtitle } from "@/lib/imported-subtitles";
import { audioOnlyPath, inspectSubtitleFiles, lowQualityPath, previewImagePath, resolveMediaPath, SUBTITLE_FILE } from "@/lib/media-files";
import { getSessionUser } from "@/lib/api-auth";
import { trashMediaWhere, visibleMediaWhere } from "@/lib/media-visibility";
import { STORAGE_OFFLINE_HINT, STORAGE_OFFLINE_MESSAGE } from "@/lib/media-storage";
import { checkMissingShare, inspectFileSystem, type FileSystemResult } from "@/lib/filesystem-probe";
import { networkShareRoot } from "@/lib/media-file-state";
import { inspectAllowedMediaPath } from "@/lib/allowed-paths";
import { validateExternalMediaUrl } from "@/lib/url-safety";
import { thumbnailDensity, thumbnailWidth } from "@/lib/thumbnail-width";
import { MAX_THUMBNAIL_INPUT_BYTES, resizeThumbnail } from "@/lib/resize-thumbnail";

export const dynamic = "force-dynamic";

const statAsync = fs.promises?.stat ?? promisify(fs.stat);
async function checkMediaShare<T>(result: FileSystemResult<T>, target: string): Promise<FileSystemResult<T>> {
  const share = result.kind === "missing" ? networkShareRoot(target) : null;
  return checkMissingShare(result, share, statAsync);
}

const readFileAsync = async (target: string): Promise<FileSystemResult<BodyInit>> => {
  const reader = fs.promises?.readFile ?? promisify(fs.readFile);
  const result = await inspectFileSystem(reader(target).then(data => data as unknown as BodyInit), target);
  return checkMediaShare(result, target);
};

async function statMediaFile(target: string): Promise<FileSystemResult<fs.Stats>> {
  const result = await checkMediaShare(await inspectFileSystem(statAsync(target), target), target);
  return result.kind === "ok" && !result.value.isFile() ? { kind: "missing" } : result;
}

function unavailableMediaResponse(temporary: boolean, notFoundMessage: string) {
  if (temporary) {
    return new NextResponse(`${STORAGE_OFFLINE_MESSAGE} ${STORAGE_OFFLINE_HINT}`, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return new NextResponse(notFoundMessage, { status: 404 });
}

// 목록에는 썸네일이 여러 장이라 끊긴 NAS를 장마다 기다리면 화면이 막힌다. 한 번 실패한 공유는 잠시 다시 묻지 않는다
const THUMB_SHARE_RETRY_MS = 20_000;
const thumbShareFailedAt = new Map<string, number>();

const CONTENT_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".opus": "audio/ogg",
  ".ogg": "audio/ogg",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

// 썸네일 주소에는 경로 해시(v=)가 붙어 파일이 바뀌면 주소도 바뀌므로 오래 캐시해도 안전하다 (lib/media-url.ts)
const PRIVATE_NO_STORE = "private, no-store";

function isSafeExternalRedirect(raw: string): boolean {
  return validateExternalMediaUrl(raw).ok;
}

function buildAssetCacheHeaders(isHidden: boolean, kind: "thumb" | "preview" | "media", versioned: boolean, etag: string): Record<string, string> {
  if (isHidden) {
    return { "Cache-Control": PRIVATE_NO_STORE, Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
  }
  const cacheControl = kind === "media"
    ? "private, max-age=300"
    : versioned
      ? "public, max-age=604800, immutable"
      : "public, max-age=3600";
  return { "Cache-Control": cacheControl, ETag: etag, Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
}

function parseByteRange(range: string, fileSize: number): { start: number; end: number } | null {
  const match = range.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match || fileSize <= 0) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Math.min(Number(rawEnd), fileSize - 1) : fileSize - 1;
  }

  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= fileSize || end < start) {
    return null;
  }
  return { start, end };
}

function getDownloadFilename(requestedName: string | null, title: string, extension: string): string {
  const name = (requestedName || title)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120);
  const withoutExtension = extension && name.toLowerCase().endsWith(extension.toLowerCase())
    ? name.slice(0, -extension.length).replace(/[. ]+$/g, "")
    : name;
  const safeBase = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(withoutExtension)
    ? `_${withoutExtension}`
    : withoutExtension;
  return `${safeBase || "video"}${extension}`;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const type = searchParams.get("type") || "video";
    const trashThumb = type === "trash-thumb";
    const isThumbnail = type === "thumb" || trashThumb;
    const download = !trashThumb && searchParams.get("download") === "1";
    const shareToken = searchParams.get("share")?.trim() ?? "";

    if (!id) return new NextResponse("ID required", { status: 400 });

    if (shareToken) {
      if (trashThumb) {
        return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_NO_STORE } });
      }
      const { resolveActiveShareLink } = await import("@/lib/share-links");
      const resolved = await resolveActiveShareLink(shareToken);
      if (!resolved || resolved.media.id !== id) {
        return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_NO_STORE } });
      }
    }

    const user = shareToken ? null : await getSessionUser();
    if (trashThumb && !user) return new NextResponse("Not found", { status: 404 });
    const visibility = trashThumb && user ? trashMediaWhere(user) : visibleMediaWhere(user);
    const media = await prisma.media.findFirst({
      where: { id, AND: visibility },
      select: { id: true, title: true, filePath: true, thumbnailPath: true, isHidden: true },
    });
    if (!media) return new NextResponse("Not found", { status: 404 });
    const storedPath = isThumbnail ? media.thumbnailPath : media.filePath;
    const isHidden = Boolean(media.isHidden);
    const disableCache = isHidden || Boolean(shareToken);
    const noStore = disableCache || trashThumb;
    const hasVersion = searchParams.has("v");
    const ifNoneMatch = req.headers.get("if-none-match");
    // 720p·480p 사본·음성만 듣기 소리 파일은 재생과 기기에 저장(download=1) 모두에 쓴다
    const q = searchParams.get("q");
    const copy = type !== "video" ? undefined
      : q === "720" || q === "480" ? { path: (file: string) => lowQualityPath(file, q === "720" ? 720 : 480), name: `${q}p`, extension: ".mp4" }
      : q === "audio" ? { path: audioOnlyPath, name: "소리", extension: ".m4a" } : undefined;
    const isLowQualityVideo = copy !== undefined;
    if (
      type !== "sub" &&
      type !== "preview" &&
      !isLowQualityVideo &&
      storedPath &&
      (storedPath.startsWith("http://") || storedPath.startsWith("https://"))
    ) {
      if (!isSafeExternalRedirect(storedPath)) {
        return new NextResponse("Invalid redirect target", { status: 400 });
      }
      const response = NextResponse.redirect(storedPath);
      response.headers.set("Cache-Control", noStore ? PRIVATE_NO_STORE : "public, max-age=3600");
      return response;
    }
    const checkAllowed =
      typeof (prisma as { settings?: { findUnique?: unknown } }).settings?.findUnique === "function"
        ? await inspectAllowedMediaPath()
        : null;

    // 자막: 영상과 같은 이름으로 저장된 .vtt (lib/media-files.ts)
    if (type === "sub") {
      const lang = searchParams.get("lang");
      const imported = /^und-import([1-9]\d*)$/.exec(lang ?? "");
      const saved = imported && await readImportedSubtitle(media.id, Number(imported[1]));
      let data: BodyInit;
      if (saved) {
        data = saved;
      } else {
        if (!lang || !media.filePath || ("." + lang + ".vtt").match(SUBTITLE_FILE)?.index !== 0) {
          return new NextResponse("Subtitle not found", { status: 404 });
        }
        if (checkAllowed) {
          const directory = await checkAllowed(path.dirname(resolveMediaPath(media.filePath)));
          if (directory.kind !== "available") return unavailableMediaResponse(directory.kind === "unavailable" && directory.temporary === true, "Subtitle not found");
        }
        const subtitles = await checkMediaShare(await inspectSubtitleFiles(media.filePath), resolveMediaPath(media.filePath));
        if (subtitles.kind !== "ok") return unavailableMediaResponse(subtitles.kind === "unavailable", "Subtitle not found");
        const subtitle = subtitles.value.find(s => s.lang === lang);
        if (!subtitle) return new NextResponse("Subtitle not found", { status: 404 });
        let verifiedSubtitlePath = subtitle.fullPath;
        if (checkAllowed) {
          const checked = await checkAllowed(subtitle.fullPath);
          if (checked.kind !== "available") return unavailableMediaResponse(checked.kind === "unavailable" && checked.temporary === true, "Subtitle not found");
          verifiedSubtitlePath = checked.path;
        }
        const result = await readFileAsync(verifiedSubtitlePath);
        if (result.kind !== "ok") return unavailableMediaResponse(result.kind === "unavailable", "Subtitle not found");
        data = result.value;
      }
      return new NextResponse(data, {
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          // 자동 번역·수동 편집 자막이 수정 직후 바로 반영되도록 no-cache를 사용한다
          "Cache-Control": disableCache ? PRIVATE_NO_STORE : "private, no-cache",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // 탐색 막대 썸네일 미리보기: 영상과 같은 이름의 .preview.jpg (lib/media-preview.ts)
    if (type === "preview") {
      const previewPath = previewImagePath(media.filePath);
      let verifiedPreviewPath = previewPath;
      if (checkAllowed) {
        const checked = await checkAllowed(previewPath);
        if (checked.kind !== "available") return unavailableMediaResponse(checked.kind === "unavailable" && checked.temporary === true, "Preview not found");
        verifiedPreviewPath = checked.path;
      }
      const statResult = await statMediaFile(verifiedPreviewPath);
      if (statResult.kind !== "ok") return unavailableMediaResponse(statResult.kind === "unavailable", "Preview not found");
      const stat = statResult.value;
      const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
      const headers = buildAssetCacheHeaders(disableCache, "preview", hasVersion, etag);
      if (!disableCache && ifNoneMatch === etag) {
        return new NextResponse(null, { status: 304, headers });
      }
      const result = await readFileAsync(verifiedPreviewPath);
      if (result.kind !== "ok") return unavailableMediaResponse(result.kind === "unavailable", "Preview not found");
      return new NextResponse(result.value, {
        headers: { "Content-Type": "image/jpeg", ...headers },
      });
    }

    const targetPath = storedPath;
    if (!targetPath) return new NextResponse("Path not found in DB", { status: 404 });

    // q=720·480·audio: 미리 만들어 둔 사본 (lib/media-transcode.ts). 없으면 원본으로 바꿔 주지 않는다 —
    // 같은 주소가 중간에 다른 파일을 가리키면 이어 받던 범위(Range)가 어긋나기 때문
    if (copy) {
      const lowPath = copy.path(targetPath);
      let verifiedLowPath = lowPath;
      if (checkAllowed) {
        const checked = await checkAllowed(lowPath);
        if (checked.kind !== "available") return unavailableMediaResponse(checked.kind === "unavailable" && checked.temporary === true, "Low quality copy not ready");
        verifiedLowPath = checked.path;
      }
      const statResult = await statMediaFile(verifiedLowPath);
      if (statResult.kind !== "ok") return unavailableMediaResponse(statResult.kind === "unavailable", "Low quality copy not ready");
      const stat = statResult.value;
      if (download) {
        const filename = getDownloadFilename(searchParams.get("filename"), `${media.title || "video"} (${copy.name})`, copy.extension);
        return streamFile(null, verifiedLowPath, attachmentDisposition(filename), { "Cache-Control": PRIVATE_NO_STORE, Vary: "Cookie", "X-Content-Type-Options": "nosniff" }, stat.size);
      }
      const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
      return streamFile(req, verifiedLowPath, "inline", buildAssetCacheHeaders(disableCache, "media", false, etag), stat.size);
    }

    // Resolve full path
    let fullPath = resolveMediaPath(targetPath);
    const thumbShare = isThumbnail ? networkShareRoot(fullPath) : null;
    if (thumbShare && Date.now() - (thumbShareFailedAt.get(thumbShare) ?? 0) < THUMB_SHARE_RETRY_MS) return unavailableMediaResponse(true, "");
    const fileFailure = (temporary: boolean) => {
      if (temporary && thumbShare) thumbShareFailedAt.set(thumbShare, Date.now());
      return unavailableMediaResponse(temporary, "File not found on disk");
    };
    if (checkAllowed) {
      const checked = await checkAllowed(fullPath);
      if (checked.kind !== "available") return fileFailure(checked.kind === "unavailable" && checked.temporary === true);
      fullPath = checked.path;
    }

    const statResult = await statMediaFile(fullPath);
    if (statResult.kind !== "ok") return fileFailure(statResult.kind === "unavailable");

    const stat = statResult.value;
    const fileSize = stat.size;
    const ext = path.extname(fullPath).toLowerCase();
    const width = type === "thumb" && !download && !req.headers.has("range")
      ? thumbnailWidth(searchParams.get("width")) : null;
    const inspectQuality = width !== null && thumbnailDensity(searchParams.get("dpr")) !== null;
    const etag = width ? `W/"${fileSize}-${stat.mtimeMs}-${stat.ctimeMs}-${stat.ino}-w${width}${inspectQuality ? "-inspect" : ""}"`
      : `W/"${fileSize}-${Math.round(stat.mtimeMs)}"`;
    const kind = isThumbnail ? "thumb" : "media";
    const cacheHeaders: Record<string, string> = download || trashThumb
      ? { "Cache-Control": PRIVATE_NO_STORE, Vary: "Cookie", "X-Content-Type-Options": "nosniff" }
      : buildAssetCacheHeaders(disableCache, kind, hasVersion, etag);

    if (width) {
      if (!disableCache) cacheHeaders["Cache-Control"] = "private, no-cache";
      if (!disableCache && ifNoneMatch === etag) return new NextResponse(null, { status: 304, headers: cacheHeaders });
      if (fileSize <= MAX_THUMBNAIL_INPUT_BYTES && [".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
        const result = await readFileAsync(fullPath);
        if (result.kind !== "ok") return unavailableMediaResponse(result.kind === "unavailable", "File not found on disk");
        if (Buffer.isBuffer(result.value)) {
          const resized = await resizeThumbnail(result.value, width, inspectQuality);
          const body = resized ?? result.value;
          return new NextResponse(new Uint8Array(body), { headers: {
            "Content-Type": resized ? "image/webp" : CONTENT_TYPES[ext], ...cacheHeaders,
          } });
        }
      }
    }

    if (!download && !trashThumb && !disableCache && !req.headers.get("range") && ifNoneMatch === etag) {
      return new NextResponse(null, { status: 304, headers: cacheHeaders });
    }

    // Sanitize title for use as filename
    const filename = getDownloadFilename(searchParams.get("filename"), media.title || "video", ext);
    const disposition = download ? attachmentDisposition(filename) : "inline";

    // 내려받기는 Range를 무시하고 파일 전체를 보낸다
    return streamFile(download ? null : req, fullPath, disposition, cacheHeaders, fileSize);
  } catch (err: unknown) {
    console.error("[api/stream GET]", err);
    return new NextResponse("Internal server error", { status: 500 });
  }
}

/** 파일 보내기. 요청에 Range가 있으면 그 부분만 (영상 위치 이동) */
function attachmentDisposition(filename: string) {
  return `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

function streamFile(req: Request | null, fullPath: string, disposition: string, cacheHeaders: Record<string, string>, fileSize: number) {
  const contentType = CONTENT_TYPES[path.extname(fullPath).toLowerCase()] ?? "application/octet-stream";
  const range = req?.headers.get("range");

  if (range) {
    const parsed = parseByteRange(range, fileSize);
    if (!parsed) {
      return new NextResponse(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${fileSize}`,
          "Accept-Ranges": "bytes",
          ...cacheHeaders,
        },
      });
    }
    const { start, end } = parsed;
    const chunksize = (end - start) + 1;
    return new NextResponse(fileResponseStream(fullPath, start, end), {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunksize.toString(),
        "Content-Type": contentType,
        "Content-Disposition": disposition,
        ...cacheHeaders,
      },
    });
  }
  return new NextResponse(fileResponseStream(fullPath), {
    status: 200,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Length": fileSize.toString(),
      "Content-Type": contentType,
      "Content-Disposition": disposition,
      ...cacheHeaders,
    },
  });
}
