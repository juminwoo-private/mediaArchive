import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache, Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import StorageRetry from "@/components/StorageRetry";
import { playbackFileState } from "@/lib/playback-file";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getOutfits } from "@/lib/media-outfits";
import { outfitAnalysisStatus } from "@/lib/outfit-analysis";
import { getSessionUser, canEditMedia, type SessionUser } from "@/lib/api-auth";
import { getThumbnailSrc } from "@/lib/media-url";
import { getExternalPlaybackInfo, getLinkConversionPlayback } from "@/lib/external-media";
import { type SearchParamsRecord } from "@/lib/media-filter";
import { listImportedSubtitleNumbers } from "@/lib/imported-subtitles";
import fs from "node:fs";
import { audioOnlyPath, findSubtitleFilesAsync, lowQualityPath } from "@/lib/media-files";
import { getUserMediaState, resumePosition, watchState } from "@/lib/library-data";
import { loadPlayQueueWindow, type QueueNeighbor } from "@/lib/play-queue";
import { formatDuration, formatResolution, formatMediaDate } from "@/lib/format-media";
import { formatFileSize } from "@/lib/format-file-size";
import Icon from "@/components/Icon";
import CommentSection from "@/components/CommentSection";
import ViewCounter from "@/components/ViewCounter";
import SaveMediaAs from "@/components/SaveMediaAs";
import { PersistentPlayerSlot, PersistentYouTubeSlot } from "@/components/PersistentPlayer";
import ExternalMediaPlayer, { type ExternalMediaPlayerProps } from "@/components/ExternalMediaPlayer";
import ExternalCinemaStage from "@/components/PlayerCinema";
import InstantQueuePanel from "@/components/InstantQueue";
import UpgradeToLocalButton from "@/components/UpgradeToLocalButton";
import ConvertToLinkButton from "@/components/ConvertToLinkButton";
import FavoriteButton from "@/components/FavoriteButton";
import WatchLaterButton from "@/components/WatchLaterButton";
import AddToPlaylist from "@/components/AddToPlaylist";
import PlayMoreMenu from "@/components/PlayMoreMenu";
import PlaybackTopTools from "@/components/PlaybackTopTools";
import MediaAlbumCard from "@/components/MediaAlbumCard";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getMarkers } from "@/lib/media-markers";
import { getPreviewInfo } from "@/lib/media-preview";
import { autoSubtitleInfo, autoSubtitlesAvailable, loadAutoSubtitleState } from "@/lib/auto-subtitles";
import { probeFileSystem } from "@/lib/filesystem-probe";
import { libraryItemDbSelect, toLibraryItem } from "@/lib/library-query";
import { playbackLibraryReturn, safePlaybackReturn } from "@/lib/library-navigation";
import { pickSimilarMedia } from "@/lib/similar-media";
import { pickStageNextRecommendations, type StageNextRecommendation } from "@/lib/stage-next";
import { archivedStageMetadata } from "@/lib/stage-guide";
import PersonAvatar from "@/components/PersonAvatar";
import MediaRow from "@/components/MediaRow";
import PlaylistPanel from "@/components/PlaylistPanel";
import CollapsibleText from "@/components/CollapsibleText";
import { featuredMusic } from "@/lib/featured-caption";
import { highlightStart } from "@/lib/highlight";
import { relatedStages, songKey } from "@/lib/stage-preview";
import { publicShareOrigin, stageCompareHref } from "@/lib/share-url";
import "../compact-page.css";

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<SearchParamsRecord> };
type NeighborMedia = QueueNeighbor;

// generateMetadata와 페이지가 같은 요청에서 조회 결과를 공유하도록 캐시
const getMedia = cache(async (id: string) => {
  const user = await getSessionUser();
  return prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(user) },
    include: {
      person: true,
      tags: { include: { tag: true } },
    },
  }).catch(() => null);
});

function sceneTitle(media: NonNullable<Awaited<ReturnType<typeof getMedia>>>) {
  const song = featuredMusic(media.title, media.memo).song;
  return song ? [media.person?.name, song].filter(Boolean).join(" · ") : media.title;
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const media = await getMedia(id);
  if (!media) return { title: "영상을 찾을 수 없음", robots: { index: false } };
  if (media.isHidden) return { title: media.title, robots: { index: false, follow: false } };
  const requestHeaders = await headers();
  const host = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host"))?.split(",")[0].trim();
  const protocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0].trim() === "https" ? "https" : "http";
  const origin = publicShareOrigin() ?? (host && /^[a-z0-9.:[\]-]+$/i.test(host) ? `${protocol}://${host}` : undefined);
  let metadataBase: URL | undefined;
  try { if (origin) metadataBase = new URL(origin); } catch {}
  const title = sceneTitle(media);
  const t = (await searchParams).t;
  const parsedTime = typeof t === "string" && /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : NaN;
  const time = Number.isFinite(parsedTime) ? formatDuration(parsedTime) : "";
  const description = time ? `${time}부터 이 장면을 감상하세요.` : "미디어 아카이브에서 이 영상을 감상하세요.";
  const ogTicketUrl = `/api/media/${encodeURIComponent(id)}/og-ticket${time ? `?t=${Math.floor(parsedTime)}` : ""}`;
  return {
    title: media.title,
    metadataBase,
    openGraph: {
      title,
      description,
      images: [{ url: ogTicketUrl, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogTicketUrl],
    },
  };
}

type PlayMediaRecord = NonNullable<Awaited<ReturnType<typeof getMedia>>>;
type LibraryMediaRow = Prisma.MediaGetPayload<{ select: typeof libraryItemDbSelect }>;
type RelatedCandidate = Omit<LibraryMediaRow, "filePath"> & {
  isExternal: boolean;
  isNas: boolean;
  isFavorite: boolean;
  watchLater?: boolean;
  watchState?: ReturnType<typeof watchState>;
};
type RelatedMediaData = {
  otherStage: RelatedCandidate | undefined;
  otherStageLabel: string | undefined;
  sameSong: RelatedCandidate[];
  sameDay: RelatedCandidate[];
  sameArtist: RelatedCandidate[];
  similarMedia: RelatedCandidate[];
  stageNext: StageNextRecommendation<RelatedCandidate>[];
};

const EMPTY_RELATED: RelatedMediaData = {
  otherStage: undefined,
  otherStageLabel: undefined,
  sameSong: [],
  sameDay: [],
  sameArtist: [],
  similarMedia: [],
  stageNext: [],
};

async function loadRelatedMedia(media: PlayMediaRecord, user: SessionUser | null, fileExists: boolean): Promise<RelatedMediaData> {
  const tagIds = media.tags.map(t => t.tagId);
  const song = featuredMusic(media.title, media.memo).song || archivedStageMetadata({ title: media.title, memo: media.memo }, media.person?.name).song || undefined;
  const songTerm = song?.match(/[\p{L}\p{N}]+/gu)?.sort((a, b) => b.length - a.length)[0];
  const dayStart = media.recordedAt ? new Date(media.recordedAt) : null;
  dayStart?.setHours(0, 0, 0, 0);
  const dayEnd = dayStart ? new Date(dayStart) : null;
  if (dayEnd) dayEnd.setDate(dayEnd.getDate() + 1);
  const artist = media.personId ? { personId: media.personId } : null;
  const day = dayStart && dayEnd ? { recordedAt: { gte: dayStart, lt: dayEnd } } : null;
  const shared = [
    ...(tagIds.length ? [{ tags: { some: { tagId: { in: tagIds } } } }] : []),
    ...(songTerm ? [{ title: { contains: songTerm } }, { memo: { contains: songTerm } }] : []),
  ];
  const groups = [artist ? [artist] : [], day ? [day] : [], shared];
  const results = await Promise.all(groups.map(conditions => conditions.length ? prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { id: { not: media.id }, type: "VIDEO" }, { OR: conditions }] },
    orderBy: [{ recordedAt: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    take: 24,
    select: libraryItemDbSelect,
  }) : []));
  const rows = [...new Map(results.flat().map(row => [row.id, row])).values()];
  const userState = await getUserMediaState(user?.id ?? null, { mediaIds: rows.map(row => row.id), includeWatchLater: true });
  const resolvedCandidates: RelatedCandidate[] = rows.map(toLibraryItem).map(m => ({
    ...m,
    isFavorite: userState.favorites.has(m.id),
    ...(user && { watchLater: userState.watchLater.has(m.id) }),
    ...(user && { watchState: watchState(userState.progress.get(m.id)) }),
  }));

  const similarMedia = pickSimilarMedia(media, resolvedCandidates);
  const otherStage = fileExists && media.type === "VIDEO"
    ? relatedStages(media, resolvedCandidates.filter(item => item.type === "VIDEO" && !item.isExternal))[0]
    : undefined;
  const otherStageLabel = otherStage && (featuredMusic(otherStage.title, otherStage.memo).stage || otherStage.title);
  const samePersonSong = song ? resolvedCandidates.filter(item => {
    const title = featuredMusic(item.title, item.memo).song;
    return Boolean(media.personId && item.person?.id === media.personId && title && songKey(title) === songKey(song)
      && (!item.sourceUrl || item.sourceUrl !== media.sourceUrl));
  }) : [];
  const sameSong = [...new Map([...samePersonSong, ...relatedStages(media, resolvedCandidates)]
    .map(item => [item.id, item])).values()].slice(0, 6);
  const dayLabel = formatMediaDate(media.recordedAt);
  const sameDay = dayLabel ? resolvedCandidates.filter(item => formatMediaDate(item.recordedAt) === dayLabel
    && !sameSong.some(stage => stage.id === item.id)).slice(0, 6) : [];
  const sameArtist = media.personId ? resolvedCandidates.filter(item => item.person?.id === media.personId
    && !sameSong.some(stage => stage.id === item.id) && !sameDay.some(stage => stage.id === item.id)).slice(0, 8) : [];

  const stageNext = pickStageNextRecommendations(media, resolvedCandidates, 3);

  return { otherStage, otherStageLabel, sameSong, sameDay, sameArtist, similarMedia, stageNext };
}

async function PlayRelatedInfo({
  relatedPromise,
  mediaId,
  compareAt,
  recordedDate,
  listQuery,
}: {
  relatedPromise: Promise<RelatedMediaData>;
  mediaId: string;
  compareAt: number;
  recordedDate: string;
  listQuery: string;
}) {
  const { otherStage, otherStageLabel, sameSong, sameDay } = await relatedPromise;
  return (
    <>
      {otherStage && <section className="play-stage-compare card card-body" aria-label="같은 곡의 다른 무대">
        <div><strong>같은 곡, 다른 무대</strong><p>{otherStageLabel}</p></div>
        <Link className="btn btn-secondary" href={stageCompareHref(mediaId, otherStage.id, compareAt)}>
          <Icon name="play" size={16} />두 무대 함께 보기
        </Link>
      </section>}

      {(sameSong.length > 0 || sameDay.length > 0) && <nav className="related-stage-navigation card card-body" aria-label="관련 무대">
        {[{ title: "같은 곡의 다른 무대", stages: sameSong }, { title: `${recordedDate} 촬영 무대`, stages: sameDay }].map(({ title, stages }) => stages.length > 0 && (
          <section key={title}>
            <h2>{title}</h2>
            <ul>{stages.map(stage => <li key={stage.id}><Link href={`/play/${stage.id}${listQuery}`}>
              {featuredMusic(stage.title, stage.memo).stage || stage.title}
              <Icon name="chevronRight" size={16} />
            </Link></li>)}</ul>
          </section>
        ))}
      </nav>}
    </>
  );
}

async function PlayRelatedNext({
  relatedPromise,
  artistName,
  hasNextMedia,
  listQuery,
}: {
  relatedPromise: Promise<RelatedMediaData>;
  artistName: string;
  hasNextMedia: boolean;
  listQuery: string;
}) {
  const { stageNext, sameArtist, similarMedia } = await relatedPromise;
  return (
    <>
      {stageNext.length > 0 && (
        <section className="play-stage-next card card-body" aria-label="이어 볼 무대 추천">
          <div className="play-stage-next-head">
            <h2>이어서 감상할 무대</h2>
            <small>최대 3개 제안</small>
          </div>
          <ul className="play-stage-next-list">
            {stageNext.map(({ media: item, label, showLabel, dateLabel }) => {
              const itemThumb = getThumbnailSrc(item.id, item.thumbnailPath);
              const metaParts = [showLabel, dateLabel].filter(Boolean);
              return (
                <li key={item.id}>
                  <Link href={`/play/${encodeURIComponent(item.id)}${listQuery}`} className="play-stage-next-card">
                    <span className="play-stage-next-thumb">
                      {itemThumb ? (
                        <ResponsiveThumbnail src={itemThumb} alt="" sizes="(max-width: 768px) 96px, 160px" decoding="async" />
                      ) : (
                        <span className="thumb-placeholder">
                          <Icon name="film" size={18} strokeWidth={1.5} />
                        </span>
                      )}
                    </span>
                    <span className="play-stage-next-info">
                      <span className="play-stage-next-badge">{label}</span>
                      <strong className="play-stage-next-title">{item.title}</strong>
                      {metaParts.length > 0 && <small className="play-stage-next-meta">{metaParts.join(" · ")}</small>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {sameArtist.length > 0 && <MediaRow kind="person" title={`${artistName}의 다른 영상`} items={sameArtist} listQuery={listQuery} />}
      {similarMedia.length > 0 && <MediaRow kind="related" title="이어서 볼 만한 영상" items={similarMedia} listQuery={listQuery} />}
      {!hasNextMedia && !stageNext.length && !sameArtist.length && !similarMedia.length && (
        <p className="play-next-empty">이어서 추천할 영상이 없습니다.</p>
      )}
    </>
  );
}

async function OtherStageLink({ relatedPromise, listQuery }: { relatedPromise: Promise<RelatedMediaData>; listQuery: string }) {
  const { sameSong } = await relatedPromise;
  const firstStage = sameSong[0];
  if (!firstStage) return null;
  const caption = featuredMusic(firstStage.title, firstStage.memo);
  return (
    <Link href={`/play/${firstStage.id}${listQuery}`} title={caption.stage || firstStage.title}>
      <Icon name="listVideo" size={15} />같은 곡의 다른 무대
    </Link>
  );
}

// 하단 "이어서 보기" 카드 (이전/다음 공용)
function UpNextCard({ media, direction, listQuery }: { media: NeighborMedia; direction: "prev" | "next"; listQuery: string }) {
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const isNext = direction === "next";
  return (
    <Link href={`/play/${media.id}${listQuery}`} className={`up-next-card${isNext ? " is-next" : ""}`} title={media.title}>
      <span className="up-next-thumb">
        {thumb ? (
          <ResponsiveThumbnail src={thumb} alt="" sizes="(max-width: 768px) 56px, 112px" decoding="async" />
        ) : (
          <span className="thumb-placeholder">
            <Icon name="film" size={20} strokeWidth={1.5} />
          </span>
        )}
      </span>
      <span className="up-next-text">
        <span className="up-next-label">
          {isNext ? <>다음 영상 <Icon name="chevronRight" size={13} /></> : <><Icon name="chevronLeft" size={13} /> 이전 영상</>}
        </span>
        <span className="up-next-title">{media.title}</span>
      </span>
    </Link>
  );
}

export default async function PlayMedia({ params, searchParams }: PageProps) {
  const [{ id }, query, user] = await Promise.all([params, searchParams, getSessionUser()]);

  const media = await getMedia(id);
  if (!media) notFound();

  const canEdit = canEditMedia(user, media);
  const fileState = await playbackFileState(media.filePath);
  const fileExists = fileState === "available";
  const offline = fileState === "unavailable";

  const externalInfo = !fileExists ? getExternalPlaybackInfo(media.sourceUrl) : null;

  if (offline || (!fileExists && !externalInfo)) {
    const { nextMedia, listQuery } = await loadPlayQueueWindow({ currentId: id, query, user });
    const returnHref = safePlaybackReturn(query.return) ?? playbackLibraryReturn(query);
    const libraryHref = /^\/library(?:\?|$)/.test(returnHref) ? returnHref : "/library";
    return (
      <div className="empty-state">
        <div className="empty-state-icon is-danger">
          <Icon name="alertTriangle" size={28} />
        </div>
        <h1 className="empty-state-title">{offline ? "저장소에 연결할 수 없습니다" : "파일을 찾을 수 없습니다"}</h1>
        <p className="empty-state-desc">{offline
          ? "NAS 연결 상태와 폴더 접근 권한을 확인해 주세요. 연결되면 영상을 다시 엽니다."
          : "파일이 이동되었거나 삭제되었을 수 있습니다. 저장 경로를 확인해 주세요."}</p>
        <div className="empty-state-actions">
          {media.filePath && <StorageRetry key={JSON.stringify([id, offline])} mediaId={id} offline={offline} />}
          {externalInfo && <a href={externalInfo.sourceUrl} className="btn btn-secondary" target="_blank" rel="noreferrer">원본으로 보기 ↗</a>}
          {nextMedia && <Link href={`/play/${nextMedia.id}${listQuery}`} className="btn btn-secondary">다음 영상</Link>}
          {user?.role === "ADMIN" && !offline && <Link className="btn btn-secondary" href="/settings#media-reconnect">옮긴 영상 다시 연결</Link>}
          {canEdit && (
            <Link href={`/edit/${media.id}`} className="btn btn-primary">
              <Icon name="pencil" size={16} />
              파일 경로 수정
            </Link>
          )}
          <Link href={libraryHref} className="btn btn-secondary" data-play-list-return>라이브러리로 이동</Link>
        </div>
      </div>
    );
  }

  const relatedPromise = loadRelatedMedia(media, user, fileExists).catch(() => EMPTY_RELATED);

  // 미리보기·자동 자막 상태·720p·480p·소리 사본은 영상 옆(NAS)에 있어 모두 비동기로 짧게 확인한다 (동기 확인은 NAS가 바쁠 때 서버 전체를 멈춘다).
  // 사본 크기는 기기에 저장 상자에 보여 주고, 크기가 있으면 사본이 있는 것이다
  const copySize = (copyPath: (videoPath: string) => string) => fileExists
    ? probeFileSystem(fs.promises.stat(copyPath(media.filePath)).then(stat => stat.size, () => null))
    : Promise.resolve(null);
  const [userState, context, markers, outfits, lowQualitySize, low480Size, audioOnlySize, legacySubtitleFiles, importedSubtitles, preview, autoSubtitleState] = await Promise.all([
    getUserMediaState(user?.id ?? null, { mediaIds: [media.id], includeWatchLater: true }),
    loadPlayQueueWindow({ currentId: id, query, user }),
    getMarkers(media.id),
    getOutfits(media.id),
    copySize(file => lowQualityPath(file, 720)),
    copySize(file => lowQualityPath(file, 480)),
    copySize(audioOnlyPath),
    fileExists ? findSubtitleFilesAsync(media.filePath) : Promise.resolve([]),
    (fileExists || externalInfo?.kind === "direct-video") ? listImportedSubtitleNumbers(media.id) : Promise.resolve([]),
    fileExists ? getPreviewInfo(media) : Promise.resolve(null),
    fileExists ? loadAutoSubtitleState(media) : Promise.resolve(null),
  ]);
  const lowQualityReady = lowQualitySize !== null;
  // 480p는 필요할 때만 만든다(720p도 끊기거나 직접 고를 때). 원본이 480p 이하거나, 만들기를 요청할 수 없는 손님이면 고를 수 없다
  const low480Status = low480Size !== null ? "ready"
    : user && fileExists && !(media.width && media.height && Math.min(media.width, media.height) <= 480) ? "idle" : "unavailable";
  // 음성만 듣기 소리 파일도 켤 때 만든다. 손님은 만들기를 요청할 수 없어 이미 있을 때만 쓸 수 있다
  const audioOnlyStatus = audioOnlySize !== null ? "ready" : user && fileExists && media.type === "VIDEO" ? "idle" : "unavailable";
  const { prevMedia, nextMedia, listQuery } = context;
  // 검색 결과의 장면 링크(?t=초)로 들어오면 그 시각부터 재생
  const requestedTime = typeof query.t === "string" && query.t.trim() ? Number(query.t) : NaN;
  const startAt = Number.isFinite(requestedTime) && requestedTime >= 0 ? requestedTime : undefined;

  const outfitStatus = outfitAnalysisStatus();
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  // 자동 번역 자막(-auto)은 플레이어가 만들어지는 대로 따로 받아 넣으므로 파일 트랙에서는 뺀다 (components/useAutoSubtitles.ts)
  const legacySubtitles = legacySubtitleFiles
    .filter(s => !s.lang.toLowerCase().endsWith("-auto"))
    .map(s => ({
      lang: s.lang,
      label: s.label,
      src: `/api/stream?id=${media.id}&type=sub&lang=${encodeURIComponent(s.lang)}`,
    }));
  const duration = formatDuration(media.durationSec);
  const resolution = formatResolution(media.height);
  const recordedDate = formatMediaDate(media.recordedAt);
  const subtitles = new Map(legacySubtitles.map(track => [track.lang, track]));
  for (const number of importedSubtitles) {
    const lang = `und-import${number}`;
    subtitles.set(lang, { lang, label: `불러온 자막 ${number}`, src: `/api/stream?id=${media.id}&type=sub&lang=${lang}` });
  }
  const canConvertToLink = Boolean(fileExists && canEdit && getLinkConversionPlayback(media.sourceUrl));
  const canUpgrade = Boolean(!fileExists && canEdit && media.sourceUrl);
  const byline = [recordedDate, `조회 ${media.viewCount.toLocaleString()}회`].filter(Boolean).join(" · ");
  const song = media.type === "VIDEO" && featuredMusic(media.title, media.memo).song;
  const playMeta = (
    <div className="play-meta">
      {media.person ? (
        <Link href={`/persons/${media.person.id}`} className="play-person" title={`${media.person.name} 인물 페이지`}>
          <PersonAvatar person={media.person} />
          <span className="play-person-text">
            <strong>{media.person.name}</strong>
            <small>{byline}</small>
          </span>
        </Link>
      ) : (
        <span className="play-byline">{byline}</span>
      )}
      <span className="play-meta-chips">
        {duration && <span className="meta-chip"><Icon name="clock" size={13} />{duration}</span>}
        {resolution && <span className="meta-chip">{resolution}</span>}
        {media.fileSize ? <span className="meta-chip"><Icon name="hardDrive" size={13} />{formatFileSize(media.fileSize)}</span> : null}
        {!fileExists && <span className="meta-chip"><Icon name="link" size={13} />링크 스트리밍</span>}
        {user && media.person && song && (
          <Link className="meta-chip" prefetch={false} title={`${media.person.name} · ${song} 방송 무대 보기`}
            href={`/discover/stages?${new URLSearchParams({ person: media.person.id, song })}`}>
            <Icon name="calendar" size={13} />무대 도감
          </Link>
        )}
      </span>
    </div>
  );

  // 제목·인물·버튼 묶음: 플레이어가 영상·장면 막대 바로 아래(반응·챕터·착장 칸 위)에 그린다
  const playHeader = (
    <section key={media.id} className="play-info" aria-label="영상 제목과 정보">
      <h1 className="play-title">{media.title}</h1>
      {media.isHidden && <p className="secret-media-notice"><Icon name="lock" size={16} />시크릿 영상 · 등록자와 관리자만 볼 수 있습니다</p>}

      <div className="play-meta-row">
        {playMeta}
        <div className="play-mobile-byline">
          {media.person && <Link href={`/persons/${media.person.id}`}>{media.person.name}</Link>}
          <span className="play-source-badge">{fileExists ? "로컬" : "링크"}</span>
        </div>
        <div className="play-actions">
          <FavoriteButton mediaId={media.id} initialFavorite={userState.favorites.has(media.id)} />
          {user && media.type === "VIDEO" && <WatchLaterButton mediaId={media.id} initialSaved={userState.watchLater.has(media.id)} />}
          <AddToPlaylist mediaId={media.id} />
          {canUpgrade && externalInfo?.kind === "direct-video" && (
            <div className="play-desktop-upgrade">
              <UpgradeToLocalButton mediaId={media.id} compact />
            </div>
          )}
          <PlayMoreMenu
            mediaId={media.id}
            canEdit={Boolean(canEdit)}
            hasLyrics={Boolean(media.lyrics)}
            isHidden={media.isHidden}
            sourceUrl={media.sourceUrl}
            canConvertToLink={canConvertToLink}
            canUpgrade={canUpgrade}
          />
        </div>
      </div>
      <nav className="play-context-links" aria-label="관련 영상과 인물">
        {media.type === "VIDEO" && <Suspense fallback={null}>
          <OtherStageLink relatedPromise={relatedPromise} listQuery={listQuery} />
        </Suspense>}
        {media.person && <Link href={`/persons/${encodeURIComponent(media.person.id)}/mindmap`}>
          <Icon name="mindmap" size={15} />{media.person.name} 마인드맵
        </Link>}
      </nav>
    </section>
  );
  // 링크 영상 플레이어(유튜브·그 밖의 외부 사이트)에 함께 넘기는 값
  const externalProps: Omit<ExternalMediaPlayerProps, "playback"> = {
    mediaId: media.id,
    title: media.title,
    autoPlay: query.autoplay === "1",
    poster: thumb ?? undefined,
    bookmarkUserId: user?.secretMode ? undefined : user?.id,
    durationSec: media.durationSec,
    lyrics: media.lyrics,
    lyricsOffsetMs: media.lyricsOffsetMs,
    canEditLyrics: Boolean(canEdit),
    resumeFrom: resumePosition(userState.progress.get(media.id)),
    trackProgress: Boolean(user),
    prev: prevMedia ? { href: `/play/${prevMedia.id}${listQuery}`, title: prevMedia.title } : null,
    next: nextMedia ? { href: `/play/${nextMedia.id}${listQuery}`, title: nextMedia.title } : null,
    loopFirst: !nextMedia && context.firstMedia && context.firstMedia.id !== media.id
      ? { href: `/play/${context.firstMedia.id}${listQuery}`, title: context.firstMedia.title }
      : null,
    markers: markers.segments,
    chapters: markers.chapters,
    canEditMarkers: Boolean(canEdit),
    canUpgrade,
    startAt,
    shareScene: media.isHidden ? undefined : { title: sceneTitle(media), origin: publicShareOrigin() },
    header: playHeader,
    listQuery,
  };

  return (
    <div className="play-page">
      {/* 9번: 세션당 1회 조회수 증가 */}
      <ViewCounter mediaId={id} />

      {/* 상단 네비게이션: 뒤로가기 및 이전/다음 영상 */}
      <div className="play-topbar">
        <Link href={context.back.href} className="back-link" data-play-list-return>
          <Icon name="arrowLeft" size={17} />
          <span>
            {context.back.label}
            {context.playlist && (
              <span className="play-back-position">{context.playlist.position}/{context.playlist.total}</span>
            )}
          </span>
        </Link>
        {context.playlist && (
          <span className="play-playlist-label" title={context.playlist.name}>
            <Icon name="listVideo" size={15} />
            <span className="play-playlist-name">{context.playlist.name}</span>
            <span>· {context.playlist.position}/{context.playlist.total}</span>
          </span>
        )}
        <nav className="play-stepper" aria-label="이전·다음 영상">
          {prevMedia ? (
            <Link href={`/play/${prevMedia.id}${listQuery}`} className="btn btn-secondary btn-sm" title={`이전 영상: ${prevMedia.title}`} aria-label="이전 영상">
              <Icon name="chevronLeft" size={16} />
              <span>이전 영상</span>
            </Link>
          ) : (
            <span className="btn btn-secondary btn-sm" aria-disabled="true">
              <Icon name="chevronLeft" size={16} />
              <span>이전 없음</span>
            </span>
          )}
          {nextMedia ? (
            <Link href={`/play/${nextMedia.id}${listQuery}`} className="btn btn-secondary btn-sm" title={`다음 영상: ${nextMedia.title}`} aria-label="다음 영상">
              <span>다음 영상</span>
              <Icon name="chevronRight" size={16} />
            </Link>
          ) : (
            <span className="btn btn-secondary btn-sm" aria-disabled="true">
              <span>다음 없음</span>
              <Icon name="chevronRight" size={16} />
            </span>
          )}
        </nav>
        <PlaybackTopTools mediaId={id} />
      </div>

      {/* 비디오 플레이어 (로컬 파일 / 직링크 <video> / YouTube·외부 링크) */}
      <div className="play-stage">
        {fileExists || externalInfo?.kind === "direct-video" ? (
          <PersistentPlayerSlot
            key={`${media.id}:${fileExists ? "local" : "direct"}`}
            mediaId={media.id}
            title={media.title}
            src={fileExists ? `/api/stream?id=${media.id}&type=video` : externalInfo!.sourceUrl}
            poster={thumb ?? undefined}
            subtitles={[...subtitles.values()]}
            lyrics={media.lyrics}
            lyricsOffsetMs={media.lyricsOffsetMs}
            canEditLyrics={Boolean(canEdit)}
            resumeFrom={resumePosition(userState.progress.get(media.id))}
            trackProgress={Boolean(user)}
            next={nextMedia ? { href: `/play/${nextMedia.id}${listQuery}`, title: nextMedia.title } : null}
            queue={context.queue}
            autoSubtitles={fileExists ? { available: autoSubtitlesAvailable(), canStart: Boolean(canEdit), status: autoSubtitleInfo(media, Infinity, autoSubtitleState).status } : undefined}
            markers={markers.segments}
            chapters={markers.chapters}
            hasSourceUrl={Boolean(media.sourceUrl)}
            canEditMarkers={Boolean(canEdit)}
            preview={preview}
            bookmarkUserId={user?.secretMode ? undefined : user?.id}
            lowQualityReady={lowQualityReady}
            low480Status={low480Status}
            audioOnlyStatus={audioOnlyStatus}
            originalQuality={resolution}
            startAt={startAt}
            shareScene={media.isHidden ? undefined : { title: sceneTitle(media), origin: publicShareOrigin() }}
            outfits={fileExists ? outfits : []}
            isLocalVideo={fileExists && media.type === "VIDEO"}
            outfitArtist={media.person?.name ?? ""}
            outfitAiConfigured={fileExists && outfitStatus.aiConfigured}
            outfitWebConfigured={fileExists && outfitStatus.webConfigured}
            outfitSourceConfigured={fileExists && outfitStatus.sourceConfigured}
            header={playHeader}
          />
        ) : (
          <ExternalCinemaStage poster={externalProps.poster}>
            {externalInfo?.kind === "youtube"
              ? <PersistentYouTubeSlot key={`${media.id}:youtube`} {...externalProps} playback={externalInfo} />
              : <ExternalMediaPlayer key={`${media.id}:external`} {...externalProps} playback={externalInfo!} />}
          </ExternalCinemaStage>
        )}
      </div>

      <div className="play-extras">
        <div data-play-panel="next">
          {(nextMedia || prevMedia) && (
            <nav className="up-next up-next-compact" aria-label="이어서 보기">
              {nextMedia && <UpNextCard media={nextMedia} direction="next" listQuery={listQuery} />}
              {prevMedia && <UpNextCard media={prevMedia} direction="prev" listQuery={listQuery} />}
            </nav>
          )}
          <InstantQueuePanel />
        </div>

        <div data-play-panel="info">
          <section className="card play-details play-details-compact" aria-label="영상 정보">
            <h2>{media.title}</h2>
            {playMeta}
          </section>

          {media.type === "VIDEO" && <MediaAlbumCard mediaId={media.id} personId={media.person?.id} />}

          <Suspense fallback={null}>
            <PlayRelatedInfo
              relatedPromise={relatedPromise}
              mediaId={media.id}
              compareAt={startAt ?? highlightStart(media.durationSec)}
              recordedDate={recordedDate}
              listQuery={listQuery}
            />
          </Suspense>
        </div>

        <div data-play-panel="next">
          {context.playlist && (
            <PlaylistPanel id={context.playlist.id} name={context.playlist.name} currentId={media.id} items={context.playlist.items} />
          )}

          <Suspense fallback={null}>
            <PlayRelatedNext
              relatedPromise={relatedPromise}
              artistName={media.person?.name ?? "이 아티스트"}
              hasNextMedia={Boolean(nextMedia)}
              listQuery={listQuery}
            />
          </Suspense>
        </div>

        <div data-play-panel="info">
          <section className="card play-details" aria-label="영상 태그와 메모">
            {media.tags.length > 0 && (
              <div className="tag-list">
                {media.tags.map(mt => (
                  <Link key={mt.tagId} href={`/?tag=${encodeURIComponent(mt.tag.name)}`} className="badge badge-link">#{mt.tag.name}</Link>
                ))}
              </div>
            )}
            {media.memo && <CollapsibleText text={media.memo} className="play-memo" />}
            {fileExists && (
              <div className="play-save">
                <SaveMediaAs key={media.id} mediaId={media.id} title={media.title} filePath={media.filePath} fileSize={media.fileSize} height={media.height} lowQualitySize={lowQualitySize} low480Size={low480Size} />
              </div>
            )}
          </section>
        </div>

        {(prevMedia || nextMedia) && (
          <div data-play-panel="next">
            <nav className="up-next up-next-desktop" aria-label="이어서 보기">
              {prevMedia ? <UpNextCard media={prevMedia} direction="prev" listQuery={listQuery} /> : <div />}
              {nextMedia ? <UpNextCard media={nextMedia} direction="next" listQuery={listQuery} /> : <div />}
            </nav>
          </div>
        )}

        <div data-play-panel="comments">
          <CommentSection mediaId={id} />
        </div>
      </div>

      {/* 전환 중 플레이어를 내려 파일 잠금을 풀어도 확인 창은 유지한다 */}
      {canConvertToLink && <ConvertToLinkButton mediaId={media.id} fileSize={media.fileSize} trigger="menu" />}
    </div>
  );
}
