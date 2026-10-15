import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { getUserMediaState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getFirstMarkers } from "@/lib/media-markers";
import { hasLowQuality } from "@/lib/media-transcode";
import ShortsFeed from "@/components/ShortsFeed";

export const metadata: Metadata = { title: "쇼츠" };
export const dynamic = "force-dynamic";

// 들어올 때마다 다른 순서로 (Fisher–Yates)
function shuffle<T>(list: T[]): T[] {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** ?person=인물 id 로 들어오면 그 인물 영상만 (인물 페이지의 "쇼츠로 보기") */
export default async function ShortsPage({ searchParams }: { searchParams: Promise<{ person?: string | string[] }> }) {
  const { person } = await searchParams;
  const user = await getSessionUser();
  const [media, userState, markers] = await Promise.all([
    prisma.media.findMany({
      where: { AND: [visibleMediaWhere(user), { type: "VIDEO" }, typeof person === "string" ? { personId: person } : {}] },
      select: { id: true, title: true, thumbnailPath: true, durationSec: true, filePath: true, person: { select: { name: true } } },
    }),
    getUserMediaState(user?.id ?? null),
    getFirstMarkers(),
  ]);

  // 파일 경로는 화면으로 넘기지 않고 720p 사본이 있는지만 알린다
  const items = shuffle(media).map(({ filePath, ...m }) => ({
    ...m,
    lowQuality: hasLowQuality(filePath),
    isFavorite: userState.favorites.has(m.id),
    marker: markers.get(m.id) ?? null,
  }));
  return <ShortsFeed items={items} trackWatch={Boolean(user)} />;
}
