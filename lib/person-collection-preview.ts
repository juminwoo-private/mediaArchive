import { hasPerformanceTitle, possibleShows } from "./broadcast-stages";
import { classify, endOfDay, excludesChannel, excludesTitle, exclusionLabels, musicShows, startOfDay, trackNames,
  type Candidate, type CollectionConfig, type ExclusionReason } from "./person-collection-shared";
import type { CollectionPreview, PreviewOutcome } from "./person-collection-shared";

export type PreviewCandidate = {
  video: Candidate;
  reportReason?: ExclusionReason;
  status?: string;
  description?: string;
  stageVerified?: boolean;
};

export function evaluateCollectionPreview(
  config: CollectionConfig,
  name: string,
  candidates: PreviewCandidate[],
  existing: { alreadySaved: ReadonlySet<string>; activeDownload: ReadonlySet<string>; addedToday: number },
  now = Date.now(),
): CollectionPreview {
  const counts = { register: 0, review: 0, exclude: 0 };
  const reasons: CollectionPreview["reasons"] = { register: {}, review: {}, exclude: {} };
  const sample: CollectionPreview["sample"] = [];
  const shown = { ...counts };
  const since = startOfDay(config.since);
  const until = config.until ? Math.min(now, endOfDay(config.until)) : now;

  function record(video: Candidate, outcome: PreviewOutcome, reason: string) {
    counts[outcome]++;
    reasons[outcome][reason] = (reasons[outcome][reason] ?? 0) + 1;
    if (shown[outcome] < 3) {
      sample.push({ video, outcome, reason });
      shown[outcome]++;
    }
  }

  for (const { video, reportReason, status, description, stageVerified } of candidates) {
    const date = Date.parse(video.publishedAt);
    const format = video.format === "shorts" || video.format === "video"
      ? video.format : video.duration > 180 ? "video" : "unknown";
    const stage = config.stage;
    const possible = stage ? possibleShows(stage, video.title) : [];
    const savedStage = possible.some(show => video.stage === musicShows[show] || video.stage?.startsWith(musicShows[show] + " · "));
    const storedTrack = video.stage?.split(" · ")[1]?.normalize("NFKC").toLowerCase();
    const tracks = trackNames(stage?.tracks ?? "");
    const verifiedStage = stageVerified ?? (savedStage && (!tracks.length || tracks.some(track => track.normalize("NFKC").toLowerCase() === storedTrack)));
    const match = classify(config, video.title, description ?? "", name, verifiedStage);
    let exclusion: ExclusionReason | undefined;
    if (status === "ignored") exclusion = "ignored";
    else if (existing.alreadySaved.has(video.id) || status === "saved" || status === "duplicate") exclusion = "duplicate";
    else if (existing.activeDownload.has(video.id)) exclusion = "downloading";
    else if (status === "review") exclusion = "pending";
    else if (reportReason === "live" || reportReason === "unavailable") exclusion = reportReason;
    else if (!Number.isFinite(date) || date < since || date >= until) exclusion = "date";
    else if (excludesChannel(config, video.channel)) exclusion = "channel";
    else if (excludesTitle(config, video.title)) exclusion = "keyword";
    else if (stage && (stageVerified === false || !possible.length)) exclusion = "stage";
    else if (match === "skip") exclusion = "mismatch";
    else if (config.format !== "all" && format !== "unknown" && format !== config.format) exclusion = format;

    if (exclusion) {
      record(video, "exclude", exclusionLabels[exclusion]);
      continue;
    }
    let reviewReason = "";
    if (config.format !== "all" && format === "unknown") reviewReason = "영상 유형 추가 확인 필요";
    else if (stage && !verifiedStage) reviewReason = "방송 채널·곡명 추가 확인 필요";
    else if (config.excludeChannels && !video.channel) reviewReason = "제외 채널 확인 필요";
    else if (status === "released") reviewReason = "제외 해제 · 재검토";
    else if (config.reviewOnly) reviewReason = "승인 후 등록";
    else if (match === "review") reviewReason = "인물 확인 필요";
    else if (stage && !tracks.length && !hasPerformanceTitle(video.title)) reviewReason = "무대 여부 확인 필요";
    else if (existing.addedToday + counts.register >= config.limit) reviewReason = "일일 자동 등록 수 초과";

    if (reviewReason) record(video, "review", reviewReason);
    else record(video, "register", "수집 조건 일치");
  }
  return { scanned: candidates.length, addedToday: existing.addedToday, counts, reasons, sample };
}
