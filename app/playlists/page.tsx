import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import LoginRequired from "@/components/LoginRequired";
import PlaylistLibrary from "@/components/PlaylistLibrary";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { smartPlaylistSummaries } from "@/lib/smart-playlists";
import { PLAYLIST_COVER_SAMPLE_SIZE, playlistCoverImages } from "@/lib/playlist-display";

export const metadata: Metadata = { title: "재생목록" };
export const dynamic = "force-dynamic";

export default async function PlaylistsPage() {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="재생목록을 만들고 보려면 먼저 로그인해 주세요." />;

  const playlists = await prisma.playlist.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: { select: { items: { where: { media: visibleMediaWhere(user) } } } },
      items: {
        where: { media: visibleMediaWhere(user) },
        orderBy: { position: "asc" },
        take: PLAYLIST_COVER_SAMPLE_SIZE,
        select: { media: { select: { id: true, thumbnailPath: true, person: { select: { id: true } } } } },
      },
    },
  });

  return (
    <PlaylistLibrary
      smartPlaylists={await smartPlaylistSummaries(user)}
      playlists={playlists.map(p => {
        const items = p.items.map(item => item.media);
        return {
          id: p.id,
          name: p.name,
          count: p._count.items,
          covers: playlistCoverImages(items),
          firstMediaId: items[0]?.id ?? null,
        };
      })}
    />
  );
}
