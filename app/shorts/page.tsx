import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { getUserMediaState } from "@/lib/library-data";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getFirstMarkers } from "@/lib/media-markers";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { hasLowQualityAsync } from "@/lib/media-transcode";
import ShortsFeed from "@/components/ShortsFeed";

export const metadata: Metadata = { title: "쇼츠" };
export const dynamic = "force-dynamic";

const SHORTS_BATCH_LIMIT = 60;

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
  const [{ person }, user] = await Promise.all([searchParams, getSessionUser()]);
  const media = await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { type: "VIDEO" }, { NOT: { filePath: "" } }, typeof person === "string" ? { personId: person } : {}] },
    orderBy: { createdAt: "desc" },
    take: SHORTS_BATCH_LIMIT,
    select: { id: true, title: true, thumbnailPath: true, durationSec: true, recordedAt: true, filePath: true, person: { select: { name: true } } },
  });
  const mediaIds = media.map(m => m.id);
  const [userState, markers, outfitRows, lowQualityFlags] = await Promise.all([
    getUserMediaState(user?.id ?? null, { mediaIds, skipProgress: true }),
    getFirstMarkers(mediaIds),
    mediaIds.length
      ? ensureOutfitSchema().then(() =>
          prisma.mediaOutfit.groupBy({
            by: ["mediaId"],
            where: { mediaId: { in: mediaIds } },
            _count: { _all: true },
          }),
        )
      : Promise.resolve([]),
    Promise.all(media.map(m => hasLowQualityAsync(m.filePath))),
  ]);
  const outfitCounts = new Map(outfitRows.map(row => [row.mediaId, row._count._all]));
  const lowQualitySet = new Set(media.filter((_, idx) => lowQualityFlags[idx]).map(m => m.id));

  // 파일 경로는 화면으로 넘기지 않고 720p 사본이 있는지만 알린다
  const items = shuffle(media).map(m => ({
    id: m.id,
    title: m.title,
    thumbnailPath: m.thumbnailPath,
    durationSec: m.durationSec,
    person: m.person,
    recordedAt: m.recordedAt ? m.recordedAt.toISOString() : null,
    outfitCount: outfitCounts.get(m.id) ?? 0,
    lowQuality: lowQualitySet.has(m.id),
    isFavorite: userState.favorites.has(m.id),
    marker: markers.get(m.id) ?? null,
  }));
  return <ShortsFeed items={items} trackWatch={Boolean(user)} />;
}
