import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import fs from "fs";
import path from "path";
import { fileResponseStream } from "@/lib/file-response-stream";
import { readImportedSubtitle } from "@/lib/imported-subtitles";
import { findSubtitleFilesAsync, lowQualityPath, previewImagePath, resolveMediaPath } from "@/lib/media-files";
import { getSessionUser } from "@/lib/api-auth";
import { trashMediaWhere, visibleMediaWhere } from "@/lib/media-visibility";
import { isFolderReachable, isNetworkPath, STORAGE_OFFLINE_HINT, STORAGE_OFFLINE_MESSAGE } from "@/lib/media-storage";
import { networkShareRoot } from "@/lib/media-file-state";
import { inspectAllowedMediaPath } from "@/lib/allowed-paths";
import { validateExternalMediaUrl } from "@/lib/url-safety";

export const dynamic = "force-dynamic";

const CONTENT_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".opus": "audio/ogg",
  ".ogg": "audio/ogg",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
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

    if (!id) return new NextResponse("ID required", { status: 400 });

    const user = await getSessionUser();
    if (trashThumb && !user) return new NextResponse("Not found", { status: 404 });
    const visibility = trashThumb && user ? trashMediaWhere(user) : visibleMediaWhere(user);
    const media = await prisma.media.findFirst({ where: { id, AND: visibility } });
    if (!media) return new NextResponse("Not found", { status: 404 });
    // NAS 공유 폴더가 끊기면 아래의 동기 파일 확인이 서버 전체를 오래 멈추므로 먼저 짧게 확인한다
    const storedPath = isThumbnail ? media.thumbnailPath : media.filePath;
    const fullStoredPath = storedPath && resolveMediaPath(storedPath);
    if (fullStoredPath && isNetworkPath(fullStoredPath) && !await isFolderReachable(networkShareRoot(fullStoredPath) ?? path.dirname(fullStoredPath))) {
      return new NextResponse(`${STORAGE_OFFLINE_MESSAGE} ${STORAGE_OFFLINE_HINT}`, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    const isHidden = Boolean(media.isHidden);
    const hasVersion = searchParams.has("v");
    const ifNoneMatch = req.headers.get("if-none-match");
    const isLowQualityVideo = type === "video" && searchParams.get("q") === "720" && !download;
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
      response.headers.set("Cache-Control", isHidden || trashThumb ? PRIVATE_NO_STORE : "public, max-age=3600");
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
      const subtitle = saved ? null : (await findSubtitleFilesAsync(media.filePath)).find(s => s.lang === lang);
      if (!saved && !subtitle) return new NextResponse("Subtitle not found", { status: 404 });
      if (!saved && subtitle && checkAllowed) {
        const checked = await checkAllowed(subtitle.fullPath);
        if (checked.kind !== "available") return new NextResponse("Subtitle not found", { status: 404 });
      }
      const data = saved || await fs.promises.readFile(subtitle!.fullPath);
      return new NextResponse(data, {
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          "Cache-Control": isHidden ? PRIVATE_NO_STORE : "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // 탐색 막대 썸네일 미리보기: 영상과 같은 이름의 .preview.jpg (lib/media-preview.ts)
    if (type === "preview") {
      const previewPath = previewImagePath(media.filePath);
      if (checkAllowed && (await checkAllowed(previewPath)).kind !== "available") {
        return new NextResponse("Preview not found", { status: 404 });
      }
      if (!fs.existsSync(previewPath)) return new NextResponse("Preview not found", { status: 404 });
      const stat = await fs.promises.stat(previewPath);
      const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
      const headers = buildAssetCacheHeaders(isHidden, "preview", hasVersion, etag);
      if (!isHidden && ifNoneMatch === etag) {
        return new NextResponse(null, { status: 304, headers });
      }
      const data = await fs.promises.readFile(previewPath);
      return new NextResponse(data, {
        headers: { "Content-Type": "image/jpeg", ...headers },
      });
    }

    const targetPath = storedPath;
    if (!targetPath) return new NextResponse("Path not found in DB", { status: 404 });

    // q=720: 미리 만들어 둔 720p 사본 (lib/media-transcode.ts). 없으면 원본으로 바꿔 주지 않는다 —
    // 같은 주소가 중간에 다른 파일을 가리키면 이어 받던 범위(Range)가 어긋나기 때문
    if (isLowQualityVideo) {
      const lowPath = lowQualityPath(targetPath);
      if (checkAllowed && (await checkAllowed(lowPath)).kind !== "available") {
        return new NextResponse("Low quality copy not ready", { status: 404 });
      }
      if (!fs.existsSync(lowPath)) return new NextResponse("Low quality copy not ready", { status: 404 });
      const stat = await fs.promises.stat(lowPath);
      const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
      return streamFile(req, lowPath, "inline", buildAssetCacheHeaders(isHidden, "media", false, etag), stat.size);
    }

    // Resolve full path
    const fullPath = resolveMediaPath(targetPath);
    if (checkAllowed && (await checkAllowed(fullPath)).kind !== "available") {
      return new NextResponse("File not found on disk", { status: 404 });
    }

    if (!fs.existsSync(fullPath)) {
      return new NextResponse("File not found on disk", { status: 404 });
    }

    const stat = await fs.promises.stat(fullPath);
    const fileSize = stat.size;
    const etag = `W/"${fileSize}-${Math.round(stat.mtimeMs)}"`;

    const ext = path.extname(fullPath).toLowerCase();
    const kind = isThumbnail ? "thumb" : "media";
    const cacheHeaders = download || trashThumb
      ? { "Cache-Control": PRIVATE_NO_STORE, Vary: "Cookie", "X-Content-Type-Options": "nosniff" }
      : buildAssetCacheHeaders(isHidden, kind, hasVersion, etag);

    if (!download && !trashThumb && !isHidden && !req.headers.get("range") && ifNoneMatch === etag) {
      return new NextResponse(null, { status: 304, headers: cacheHeaders });
    }

    // Sanitize title for use as filename
    const filename = getDownloadFilename(searchParams.get("filename"), media.title || "video", ext);
    const disposition = download
      ? `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`
      : `inline`;

    // 내려받기는 Range를 무시하고 파일 전체를 보낸다
    return streamFile(download ? null : req, fullPath, disposition, cacheHeaders, fileSize);
  } catch (err: unknown) {
    console.error("[api/stream GET]", err);
    return new NextResponse("Internal server error", { status: 500 });
  }
}

/** 파일 보내기. 요청에 Range가 있으면 그 부분만 (영상 위치 이동) */
function streamFile(req: Request | null, fullPath: string, disposition: string, cacheHeaders: Record<string, string>, fileSize = fs.statSync(fullPath).size) {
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
