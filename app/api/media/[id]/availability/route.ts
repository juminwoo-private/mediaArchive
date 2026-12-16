import { getSessionUser, notFound } from "@/lib/api-auth";
import { getExternalPlaybackInfo } from "@/lib/external-media";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { playbackFileState } from "@/lib/playback-file";
import { prisma } from "@/lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  const { id } = await params;
  const media = await prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(user) },
    select: { filePath: true, sourceUrl: true },
  });
  if (!media) return notFound("영상을 찾을 수 없습니다.");
  const status = await playbackFileState(media.filePath, true);
  return Response.json({
    status,
    originalUrl: getExternalPlaybackInfo(media.sourceUrl)?.sourceUrl,
    canReconnect: user?.role === "ADMIN",
  }, { headers: { "Cache-Control": "private, no-store" } });
}
