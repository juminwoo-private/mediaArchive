import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { getThumbnailSrc } from "@/lib/media-url";
import LoginRequired from "@/components/LoginRequired";
import PlaylistEditor from "@/components/PlaylistEditor";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { AUDIO_EXTENSIONS } from "@/lib/media-files";
import { extname } from "node:path";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }> };

// generateMetadata와 페이지가 같은 요청에서 조회 결과를 공유하도록 캐시 (본인 재생목록만)
const getOwnPlaylist = cache(async (id: string) => {
  const user = await getSessionUser();
  if (!user) return { user, playlist: null };
  const playlist = await prisma.playlist.findUnique({
    where: { id },
    include: {
      items: {
        where: { media: visibleMediaWhere(user) },
        orderBy: { position: "asc" },
        include: {
          media: { select: { id: true, title: true, thumbnailPath: true, filePath: true, durationSec: true, person: { select: { name: true } } } },
        },
      },
    },
  });
  return { user, playlist: playlist?.userId === user.id ? playlist : null };
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const { playlist } = await getOwnPlaylist(id);
  return { title: playlist?.name ?? "재생목록" };
}

export default async function PlaylistPage({ params }: PageProps) {
  const { id } = await params;
  const { user, playlist } = await getOwnPlaylist(id);
  if (!user) return <LoginRequired description="재생목록을 보려면 먼저 로그인해 주세요." />;
  if (!playlist) notFound();

  return (
    <PlaylistEditor
      playlist={{ id: playlist.id, name: playlist.name }}
      initialItems={playlist.items.map(({ media }) => ({
        id: media.id,
        title: media.title,
        thumb: getThumbnailSrc(media.id, media.thumbnailPath),
        durationSec: media.durationSec,
        personName: media.person?.name ?? null,
        audioOnly: AUDIO_EXTENSIONS.has(extname(media.filePath).toLowerCase()),
      }))}
    />
  );
}
