import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { getThumbnailSrc } from "@/lib/media-url";
import LoginRequired from "@/components/LoginRequired";
import PlaylistLibrary from "@/components/PlaylistLibrary";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { smartPlaylistSummaries } from "@/lib/smart-playlists";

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
      // 첫 영상의 썸네일을 표지로 쓴다
      items: { where: { media: visibleMediaWhere(user) }, orderBy: { position: "asc" }, take: 1, include: { media: { select: { id: true, thumbnailPath: true } } } },
    },
  });

  return (
    <PlaylistLibrary
      smartPlaylists={await smartPlaylistSummaries(user)}
      playlists={playlists.map(p => {
        const first = p.items[0]?.media;
        return {
          id: p.id,
          name: p.name,
          count: p._count.items,
          cover: first ? getThumbnailSrc(first.id, first.thumbnailPath) : null,
          firstMediaId: first?.id ?? null,
        };
      })}
    />
  );
}
