import type { Metadata } from "next";
import Link from "next/link";
import Icon from "@/components/Icon";
import StageVersusGame, { type VersusDeck, type VersusStage } from "@/components/StageVersusGame";
import { getSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getFirstMarkers } from "@/lib/media-markers";
import { hasLowQualityAsync } from "@/lib/media-transcode";
import { featuredMusic } from "@/lib/featured-caption";
import { displayTitle } from "@/lib/format-media";
import { highlightStart } from "@/lib/highlight";
import { songKey } from "@/lib/stage-preview";

export const metadata: Metadata = { title: "15초 무대 VS" };
export const dynamic = "force-dynamic";

export default async function VersusPage() {
  const user = await getSessionUser();
  const rows = await prisma.media.findMany({
    where: {
      AND: [
        visibleMediaWhere(user),
        { type: "VIDEO" },
        { NOT: { filePath: "" } },
        { thumbnailPath: { not: null } },
        { NOT: { thumbnailPath: "" } },
      ],
    },
    orderBy: [{ viewCount: "desc" }, { createdAt: "desc" }],
    take: 80,
    select: {
      id: true,
      title: true,
      memo: true,
      filePath: true,
      thumbnailPath: true,
      durationSec: true,
      recordedAt: true,
      person: { select: { id: true, name: true } },
    },
  });
  const mediaIds = rows.map(r => r.id);
  const [markers, lowQualityFlags] = await Promise.all([
    getFirstMarkers(mediaIds),
    Promise.all(rows.map(item => hasLowQualityAsync(item.filePath))),
  ]);

  const stages: VersusStage[] = rows.map((item, idx) => {
    const marker = markers.get(item.id);
    const rawStart = marker ? Math.floor(marker.startSec) : highlightStart(item.durationSec);
    const maxStart = item.durationSec && item.durationSec > 1 ? Math.floor(item.durationSec) - 1 : rawStart;
    const startSec = Math.max(0, Math.min(rawStart, maxStart));
    const music = featuredMusic(item.title, item.memo);
    return {
      id: item.id,
      title: displayTitle(item.title),
      song: music.song || null,
      stageLabel: music.stage || displayTitle(item.title),
      artist: item.person?.name ?? null,
      thumbnailPath: item.thumbnailPath,
      recordedAt: item.recordedAt ? item.recordedAt.toISOString() : null,
      startSec,
      durationSec: item.durationSec ?? null,
      lowQuality: lowQualityFlags[idx] ?? false,
      sceneLabel: marker?.label ?? "하이라이트",
    };
  });

  const decks: VersusDeck[] = [];
  if (stages.length >= 2) {
    decks.push({
      id: "all-4",
      label: stages.length >= 4 ? "전체 무대 4강" : "오늘의 1:1 매치",
      size: stages.length >= 4 ? 4 : 2,
      stages,
    });
  }
  if (stages.length >= 8) {
    decks.push({
      id: "all-8",
      label: "전체 무대 8강",
      size: 8,
      stages,
    });
  }

  const bySong = new Map<string, { label: string; list: VersusStage[] }>();
  for (const stage of stages) {
    if (!stage.song) continue;
    const key = songKey(stage.song);
    const entry = bySong.get(key);
    if (entry) entry.list.push(stage);
    else bySong.set(key, { label: stage.song, list: [stage] });
  }
  for (const [key, entry] of bySong) {
    if (entry.list.length >= 2) {
      decks.push({
        id: `song-${key}`,
        label: `같은 곡: ${entry.label} (${entry.list.length}편)`,
        size: entry.list.length >= 4 ? 4 : 2,
        stages: entry.list,
      });
    }
  }

  const byArtist = new Map<string, { label: string; list: VersusStage[] }>();
  for (const stage of stages) {
    if (!stage.artist) continue;
    const entry = byArtist.get(stage.artist);
    if (entry) entry.list.push(stage);
    else byArtist.set(stage.artist, { label: stage.artist, list: [stage] });
  }
  for (const [artist, entry] of byArtist) {
    if (entry.list.length >= 4) {
      decks.push({
        id: `artist-${artist}`,
        label: `${artist} 직캠 월드컵 (${entry.list.length}편)`,
        size: entry.list.length >= 8 ? 8 : 4,
        stages: entry.list,
      });
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">15초 무대 밸런스 게임</h1>
          <p className="page-subtitle">하이라이트를 바로 비교하며 오늘의 원픽 무대를 골라 보세요.</p>
        </div>
        <Link href="/" className="btn btn-secondary btn-sm">
          <Icon name="arrowLeft" size={16} />
          홈으로
        </Link>
      </div>

      {decks.length === 0 ? (
        <div className="empty-state">
          <span className="empty-state-icon"><Icon name="zap" size={28} /></span>
          <h2 className="empty-state-title">비교할 영상이 2편 이상 필요해요</h2>
          <p className="empty-state-desc">썸네일이 있는 영상을 2편 이상 보관함에 추가하면 바로 토너먼트를 시작할 수 있습니다.</p>
          <Link href="/library" className="btn btn-primary">보관함 둘러보기</Link>
        </div>
      ) : (
        <StageVersusGame decks={decks} />
      )}
    </div>
  );
}
