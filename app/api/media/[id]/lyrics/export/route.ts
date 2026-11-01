import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { parseLyrics, lyricsToVtt } from "@/lib/lyrics";
import { attachmentFilename } from "@/lib/download-filename";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  const media = await prisma.media.findFirst({ where: { id: (await params).id, AND: visibleMediaWhere(user) } });
  if (!media) return notFound("영상을 찾을 수 없습니다");
  let cues;
  try { cues = parseLyrics(media.lyrics ?? "").cues; }
  catch { return notFound("저장된 시간 가사를 읽을 수 없습니다"); }
  if (!cues.some(cue => cue.text)) return notFound("저장된 시간 가사가 없습니다");
  const text = lyricsToVtt(cues, media.lyricsOffsetMs, media.durationSec ?? undefined);
  return new Response(text, { headers: {
    "Content-Type": "text/vtt; charset=utf-8",
    "Content-Disposition": attachmentFilename(media.title, ".lyrics.vtt"),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
