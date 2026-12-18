import { featuredMusic } from "@/lib/featured-caption";
import { formatMediaDate } from "@/lib/format-media";
import type { WatchState } from "@/lib/media-filter";
import { getYouTubeVideoId } from "@/lib/media-url";
import { koreanDay, musicShows } from "@/lib/person-collection-shared";
import { pickSimilarMedia } from "@/lib/similar-media";
import { archivedStageMetadata, stageDate, stageSongsMatch } from "@/lib/stage-guide";

export interface StageNextSource {
  id: string;
  title: string;
  memo: string | null;
  sourceUrl?: string | null;
  thumbnailPath: string | null;
  recordedAt?: string | Date | null;
  createdAt: string | Date;
  watchState?: WatchState;
  person?: { id: string; name: string } | null;
  tags?: { tag: { name: string } }[];
}

export type StageNextKind = "same-song-stage" | "same-artist-unwatched" | "similar";

export interface StageNextRecommendation<T extends StageNextSource = StageNextSource> {
  media: T;
  kind: StageNextKind;
  label: string;
  showLabel: string | null;
  dateLabel: string;
}

function normalizedSourceKey(sourceUrl?: string | null): string | null {
  if (!sourceUrl) return null;
  const trimmed = sourceUrl.trim();
  if (!trimmed) return null;
  const ytId = getYouTubeVideoId(trimmed);
  if (ytId) return `yt:${ytId}`;
  return `url:${trimmed.toLowerCase()}`;
}

function extractStageDescriptor(item: Pick<StageNextSource, "title" | "memo" | "recordedAt" | "person">) {
  const meta = archivedStageMetadata({ title: item.title, memo: item.memo }, item.person?.name);
  const caption = featuredMusic(item.title, item.memo);
  const showLabel = (meta.show ? musicShows[meta.show] : caption.stage) || null;
  const broadcastDate = stageDate(item.memo ?? "") ?? stageDate(item.title, true);
  let recordedDate: string | null = null;
  if (!broadcastDate && item.recordedAt) {
    const parsed = item.recordedAt instanceof Date ? item.recordedAt : new Date(item.recordedAt);
    if (Number.isFinite(parsed.getTime())) {
      recordedDate = koreanDay(parsed.getTime());
    }
  }
  const compareDate = broadcastDate ?? recordedDate;
  const dateLabel = broadcastDate ? broadcastDate.replaceAll("-", ".") : formatMediaDate(item.recordedAt);
  const song = meta.song || caption.song || "";
  return { show: meta.show, song, showLabel, broadcastDate, compareDate, dateLabel };
}

/**
 * 재생 화면의 "다음 영상" 영역에 제안할 최대 3개 영상을 우선순위대로 고른다.
 * 1순위: 같은 가수·같은 곡의 다른 방송 무대 (이미 본 무대 포함 — 비교 감상 지원)
 * 2순위: 같은 가수의 미시청 영상
 * 3순위: 기존 유사 영상 (pickSimilarMedia)
 */
export function pickStageNextRecommendations<T extends StageNextSource>(
  current: StageNextSource,
  candidates: readonly T[],
  limit = 3,
): StageNextRecommendation<T>[] {
  if (limit <= 0 || !candidates.length) return [];

  const currentSource = normalizedSourceKey(current.sourceUrl);
  const seenIds = new Set<string>([current.id]);
  const seenSources = new Set<string>(currentSource ? [currentSource] : []);
  const picked: StageNextRecommendation<T>[] = [];

  const eligible = candidates.filter(candidate => {
    if (seenIds.has(candidate.id)) return false;
    const srcKey = normalizedSourceKey(candidate.sourceUrl);
    if (srcKey && seenSources.has(srcKey)) return false;
    return true;
  });

  const accept = (candidate: T, kind: StageNextKind, label: string, descriptor?: ReturnType<typeof extractStageDescriptor>) => {
    if (picked.length >= limit) return false;
    if (seenIds.has(candidate.id)) return false;
    const srcKey = normalizedSourceKey(candidate.sourceUrl);
    if (srcKey && seenSources.has(srcKey)) return false;
    const info = descriptor ?? extractStageDescriptor(candidate);
    seenIds.add(candidate.id);
    if (srcKey) seenSources.add(srcKey);
    picked.push({
      media: candidate,
      kind,
      label,
      showLabel: info.showLabel,
      dateLabel: info.dateLabel,
    });
    return true;
  };

  const currentInfo = extractStageDescriptor(current);
  const artistId = current.person?.id ?? null;

  // 1순위: 같은 가수·같은 곡의 다른 방송 (시청 완료 무대도 포함해 비교 감상 지원)
  if (artistId && currentInfo.song) {
    const sameSongStages = eligible
      .map(candidate => ({ candidate, info: extractStageDescriptor(candidate) }))
      .filter(({ candidate, info }) => {
        if (candidate.person?.id !== artistId) return false;
        if (!info.song || !stageSongsMatch(info.song, currentInfo.song)) return false;
        if (info.show && currentInfo.show && info.show !== currentInfo.show) return true;
        if (info.show && info.compareDate && currentInfo.compareDate && info.compareDate !== currentInfo.compareDate) return true;
        if (info.showLabel && currentInfo.showLabel && info.showLabel !== currentInfo.showLabel) return true;
        return Boolean(info.compareDate && currentInfo.compareDate && info.compareDate !== currentInfo.compareDate);
      })
      .sort((a, b) => {
        const aDiffShow = a.info.show && currentInfo.show && a.info.show !== currentInfo.show ? 1 : 0;
        const bDiffShow = b.info.show && currentInfo.show && b.info.show !== currentInfo.show ? 1 : 0;
        if (aDiffShow !== bDiffShow) return bDiffShow - aDiffShow;
        const aUnwatched = a.candidate.watchState !== "watched" ? 1 : 0;
        const bUnwatched = b.candidate.watchState !== "watched" ? 1 : 0;
        if (aUnwatched !== bUnwatched) return bUnwatched - aUnwatched;
        const aDate = a.info.compareDate ?? "";
        const bDate = b.info.compareDate ?? "";
        if (aDate !== bDate) return bDate.localeCompare(aDate);
        return new Date(b.candidate.createdAt).getTime() - new Date(a.candidate.createdAt).getTime();
      });

    for (const { candidate, info } of sameSongStages) {
      if (picked.length >= limit) break;
      accept(candidate, "same-song-stage", "같은 곡 · 다른 무대", info);
    }
  }

  // 2순위: 같은 가수의 미시청 영상 (비로그인/공유 화면에서는 중립 라벨 사용)
  if (picked.length < limit && artistId) {
    const sameArtistUnwatched = eligible
      .filter(candidate => !seenIds.has(candidate.id) && candidate.person?.id === artistId && candidate.watchState !== "watched")
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    for (const candidate of sameArtistUnwatched) {
      if (picked.length >= limit) break;
      const label = candidate.watchState === undefined ? "같은 가수의 다른 영상" : "같은 가수 · 안 본 영상";
      accept(candidate, "same-artist-unwatched", label);
    }
  }

  // 3순위: 기존 유사 영상
  if (picked.length < limit) {
    const remaining = eligible.filter(candidate => !seenIds.has(candidate.id));
    for (const candidate of pickSimilarMedia(current, remaining, limit - picked.length)) {
      if (picked.length >= limit) break;
      accept(candidate, "similar", "추천 영상");
    }
  }

  return picked;
}
