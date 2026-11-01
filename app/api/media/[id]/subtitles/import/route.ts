import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canEditMedia, forbidden, getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { resolveMediaPath } from "@/lib/media-files";
import { MAX_SUBTITLE_BYTES, parseSubtitleFile } from "@/lib/subtitle-import";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const media = await prisma.media.findFirst({ where: { id: (await params).id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  if (!canEditMedia(user, media)) return forbidden("등록자와 관리자만 자막을 불러올 수 있습니다");
  const length = Number(req.headers.get("content-length"));
  if (length > MAX_SUBTITLE_BYTES + 65536) return NextResponse.json({ error: "자막 파일은 2MB 이하여야 합니다." }, { status: 413 });
  let file: File;
  try {
    const value = (await req.formData()).get("file");
    if (!(value instanceof File)) throw new Error("자막 파일을 선택해 주세요.");
    file = value;
    if (file.size > MAX_SUBTITLE_BYTES) return NextResponse.json({ error: "자막 파일은 2MB 이하여야 합니다." }, { status: 413 });
    const { vtt, count } = parseSubtitleFile(file.name, new Uint8Array(await file.arrayBuffer()));
    const video = resolveMediaPath(media.filePath);
    if (!(await fs.stat(video)).isFile()) throw new Error("영상 파일을 찾을 수 없습니다.");
    const base = path.join(path.dirname(video), path.basename(video, path.extname(video)));
    for (let index = 1; index <= 1000; index++) {
      const lang = `und-import${index}`;
      try {
        await fs.writeFile(`${base}.${lang}.vtt`, vtt, { encoding: "utf8", flag: "wx" });
        return NextResponse.json({ lang, label: `불러온 자막 ${index}`, src: `/api/stream?id=${encodeURIComponent(media.id)}&type=sub&lang=${lang}`, count });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    throw new Error("불러온 자막이 너무 많습니다.");
  } catch (error) {
    const message = error instanceof Error && !("code" in error) ? error.message : "자막 파일을 저장하지 못했습니다. 영상 폴더를 확인해 주세요.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
