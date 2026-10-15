import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import fs from "fs";
import path from "path";
import { Readable } from "node:stream";
import { findSubtitleFiles, lowQualityPath, previewImagePath, resolveMediaPath } from "@/lib/media-files";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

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
const THUMB_CACHE_CONTROL = "private, no-store";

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
    const type = searchParams.get("type") || "video"; // "video" | "thumb" | "sub" | "preview" (video는 q=720이면 720p 사본)
    const download = searchParams.get("download") === "1";

    if (!id) return new NextResponse("ID required", { status: 400 });

    const user = await getSessionUser();
    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
    if (!media) return new NextResponse("Not found", { status: 404 });

    // 자막: 영상과 같은 이름으로 저장된 .vtt (lib/media-files.ts)
    if (type === "sub") {
      const lang = searchParams.get("lang");
      const subtitle = findSubtitleFiles(media.filePath).find(s => s.lang === lang);
      if (!subtitle) return new NextResponse("Subtitle not found", { status: 404 });
      return new NextResponse(fs.readFileSync(subtitle.fullPath), {
        headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store" },
      });
    }

    // 탐색 막대 썸네일 미리보기: 영상과 같은 이름의 .preview.jpg (lib/media-preview.ts)
    if (type === "preview") {
      const previewPath = previewImagePath(media.filePath);
      if (!fs.existsSync(previewPath)) return new NextResponse("Preview not found", { status: 404 });
      return new NextResponse(fs.readFileSync(previewPath), {
        headers: { "Content-Type": "image/jpeg", "Cache-Control": THUMB_CACHE_CONTROL, Vary: "Cookie" },
      });
    }

    const targetPath = type === "thumb" ? media.thumbnailPath : media.filePath;
    if (!targetPath) return new NextResponse("Path not found in DB", { status: 404 });

    // q=720: 미리 만들어 둔 720p 사본 (lib/media-transcode.ts). 없으면 원본으로 바꿔 주지 않는다 —
    // 같은 주소가 중간에 다른 파일을 가리키면 이어 받던 범위(Range)가 어긋나기 때문
    if (type === "video" && searchParams.get("q") === "720" && !download) {
      const lowPath = lowQualityPath(targetPath);
      if (!fs.existsSync(lowPath)) return new NextResponse("Low quality copy not ready", { status: 404 });
      return streamFile(req, lowPath, "inline", { "Cache-Control": THUMB_CACHE_CONTROL, Vary: "Cookie" });
    }

    // If it's an HTTP URL (like youtube thumb), redirect
    if (targetPath.startsWith("http://") || targetPath.startsWith("https://")) {
      const response = NextResponse.redirect(targetPath);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }

    // Resolve full path
    const fullPath = resolveMediaPath(targetPath);

    if (!fs.existsSync(fullPath)) {
      return new NextResponse("File not found on disk", { status: 404 });
    }

    const stat = fs.statSync(fullPath);
    const fileSize = stat.size;

    const ext = path.extname(fullPath).toLowerCase();
    const cacheHeaders: Record<string, string> = { "Cache-Control": THUMB_CACHE_CONTROL, Vary: "Cookie" };

    // Sanitize title for use as filename
    const filename = getDownloadFilename(searchParams.get("filename"), media.title || "video", ext);
    const disposition = download
      ? `attachment; filename*=UTF-8''${encodeURIComponent(filename).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`
      : `inline`;

    // 내려받기는 Range를 무시하고 파일 전체를 보낸다
    return streamFile(download ? null : req, fullPath, disposition, cacheHeaders, fileSize);
  } catch (err: unknown) {
    return new NextResponse((err as Error).message, { status: 500 });
  }
}

/** 파일 보내기. 요청에 Range가 있으면 그 부분만 (영상 위치 이동) */
function streamFile(req: Request | null, fullPath: string, disposition: string, cacheHeaders: Record<string, string>, fileSize = fs.statSync(fullPath).size) {
  const contentType = CONTENT_TYPES[path.extname(fullPath).toLowerCase()] ?? "application/octet-stream";
  const range = req?.headers.get("range");
  // 응답 취소 시 파일 읽기도 종료하고, 수신 속도에 맞춰 읽는다.
  const toStream = (file: fs.ReadStream) => Readable.toWeb(file) as ReadableStream<Uint8Array>;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunksize = (end - start) + 1;
    return new NextResponse(toStream(fs.createReadStream(fullPath, { start, end })), {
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
  return new NextResponse(toStream(fs.createReadStream(fullPath)), {
    status: 200,
    headers: {
      "Content-Length": fileSize.toString(),
      "Content-Type": contentType,
      "Content-Disposition": disposition,
      ...cacheHeaders,
    },
  });
}
