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
  const resolvedBase = path.resolve(PUBLIC_MEDIA_DIR);
  const fullPath = path.resolve(resolvedBase, ...parts);
  const rel = path.relative(resolvedBase, fullPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return missing();
  const canonical = (value: string) => path.resolve(resolveMediaPath(value)).toLowerCase();
  const requestedLower = fullPath.toLowerCase();
  const fileName = parts.at(-1) ?? "";
  const stemName = fileName.replace(SUBTITLE_FILE, "");
  // 공개 폴더의 등록된 영상·썸네일·자막만 제공한다. 중복 경로 중 하나라도 숨겼으면 보호한다.
  const medias = await prisma.media.findMany({
    where: {
      OR: [
        { filePath: { endsWith: fileName } },
        { thumbnailPath: { endsWith: fileName } },
        ...(stemName !== fileName ? [{ filePath: { contains: stemName } }] : []),
      ],
    },
    select: { id: true, filePath: true, thumbnailPath: true, userId: true, isHidden: true, deletedAt: true },
  });
  const matches = medias.flatMap(media => {
    if (canonical(media.filePath) === requestedLower) return [{ media, type: "video", lang: "" }];
    if (media.thumbnailPath && !media.thumbnailPath.startsWith("http") && canonical(media.thumbnailPath) === requestedLower) return [{ media, type: "thumb", lang: "" }];
    const video = canonical(media.filePath);
    const stem = video.slice(0, -path.extname(video).length);
    const subtitle = requestedLower.match(SUBTITLE_FILE);
    if (subtitle && path.dirname(requestedLower) === path.dirname(video) && requestedLower === `${stem}.${subtitle[1]}.vtt`) return [{ media, type: "sub", lang: subtitle[1] }];
    return [];
  });
  if (!matches.length || matches.some(match => !canViewMedia(user, match.media))) return missing();
  const match = matches[0];
  const url = new URL(req.url);
  url.pathname = "/api/stream";
  url.search = "";
  url.searchParams.set("id", match.media.id);
  url.searchParams.set("type", match.type);
  if (match.lang) url.searchParams.set("lang", match.lang);
  return streamMedia(new Request(url, { headers: req.headers }));
}
