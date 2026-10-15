import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { canViewMedia } from "@/lib/media-visibility";
import { PUBLIC_MEDIA_DIR, resolveMediaPath, SUBTITLE_FILE } from "@/lib/media-files";
import { GET as streamMedia } from "@/app/api/stream/route";

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path;
  const missing = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  if (parts.some(part => !part || part === "." || part === ".." || /[\\/\0]/.test(part))) return missing();
  const user = await getSessionUser();
  const fullPath = path.resolve(PUBLIC_MEDIA_DIR, ...parts);
  if (!fullPath.startsWith(PUBLIC_MEDIA_DIR + path.sep)) return missing();
  const canonical = (value: string) => path.resolve(resolveMediaPath(value)).toLowerCase();
  // 공개 폴더의 등록된 영상·썸네일·자막만 제공한다. 중복 경로 중 하나라도 숨겼으면 보호한다.
  const medias = await prisma.media.findMany({ select: { id: true, filePath: true, thumbnailPath: true, userId: true, isHidden: true, deletedAt: true } });
  const matches = medias.flatMap(media => {
    if (canonical(media.filePath) === fullPath.toLowerCase()) return [{ media, type: "video", lang: "" }];
    if (media.thumbnailPath && !media.thumbnailPath.startsWith("http") && canonical(media.thumbnailPath) === fullPath.toLowerCase()) return [{ media, type: "thumb", lang: "" }];
    const video = canonical(media.filePath);
    const stem = video.slice(0, -path.extname(video).length);
    const subtitle = fullPath.toLowerCase().match(SUBTITLE_FILE);
    if (subtitle && path.dirname(fullPath).toLowerCase() === path.dirname(video) && fullPath.toLowerCase() === `${stem}.${subtitle[1]}.vtt`) return [{ media, type: "sub", lang: subtitle[1] }];
    return [];
  });
  if (!matches.length || matches.some(match => !canViewMedia(user, match.media))) return missing();
  const match = matches[0];
  const url = new URL(req.url);
  url.pathname = "/api/stream";
  url.searchParams.set("id", match.media.id);
  url.searchParams.set("type", match.type);
  if (match.lang) url.searchParams.set("lang", match.lang);
  return streamMedia(new Request(url, { headers: req.headers }));
}
