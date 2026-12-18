import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { loadAutoSubtitleState } from "@/lib/auto-subtitles";
import { translatedCuesToSrt } from "@/lib/subtitle-export";
import { attachmentFilename } from "@/lib/download-filename";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  const media = await prisma.media.findFirst({ where: { id: (await params).id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  const text = translatedCuesToSrt((await loadAutoSubtitleState(media))?.cues ?? []);
  if (!text) return notFound("내보낼 번역 자막이 없습니다");
  return new Response(`\uFEFF${text}`, { headers: {
    "Content-Type": "application/x-subrip; charset=utf-8",
    "Content-Disposition": attachmentFilename(media.title, ".ko.srt"),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
