import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import fs from "fs";
import { prisma } from "@/lib/prisma";
import { getOutfits } from "@/lib/media-outfits";
import { outfitAnalysisStatus } from "@/lib/outfit-analysis";
import { getSessionUser, canEditMedia, type SessionUser } from "@/lib/api-auth";
import { getThumbnailSrc } from "@/lib/media-url";
import { EMPTY_FILTER, filterAndSortMedia, parseLibraryFilter, toLibraryQuery, type SearchParamsRecord } from "@/lib/media-filter";
import { findSubtitleFiles, resolveMediaPath } from "@/lib/media-files";
import { getUserMediaState, resumePosition, watchState, type UserMediaState } from "@/lib/library-data";
import { formatDuration, formatResolution, formatMediaDate } from "@/lib/format-media";
import { formatFileSize } from "@/lib/format-file-size";
import Icon from "@/components/Icon";
import CommentSection from "@/components/CommentSection";
import ViewCounter from "@/components/ViewCounter";
import SaveMediaAs from "@/components/SaveMediaAs";
import { PersistentPlayerSlot } from "@/components/PersistentPlayer";
import FavoriteButton from "@/components/FavoriteButton";
import AddToPlaylist from "@/components/AddToPlaylist";
import MediaVisibilityButton from "@/components/MediaVisibilityButton";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getMarkers } from "@/lib/media-markers";
import { getPreviewInfo } from "@/lib/media-preview";
import { hasLowQuality } from "@/lib/media-transcode";
import { autoSubtitleInfo, autoSubtitlesAvailable } from "@/lib/auto-subtitles";
import { pickSimilarMedia } from "@/lib/similar-media";
import PersonAvatar from "@/components/PersonAvatar";
import MediaRow from "@/components/MediaRow";
import PlaylistPanel from "@/components/PlaylistPanel";
import CollapsibleText from "@/components/CollapsibleText";
import { featuredMusic } from "@/lib/featured-caption";
import { highlightStart } from "@/lib/highlight";
import { relatedStages } from "@/lib/stage-preview";
import { publicShareOrigin, stageCompareHref } from "@/lib/share-url";

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<SearchParamsRecord> };
type NeighborMedia = { id: string; title: string; thumbnailPath: string | null };

interface PlayContext {
  prevMedia: NeighborMedia | null;
  nextMedia: NeighborMedia | null;
  /** 이전/다음 영상 링크에 붙여 같은 목록 순서를 이어가게 하는 쿼리스트링 */
  listQuery: string;
  /** 지금 보는 목록 전체 (랜덤 재생이 여기서 고른다) */
  queue: NeighborMedia[];
  back: { href: string; label: string };
  /** 재생목록에서 재생 중이면 이름·순서와 목록 전체 (재생목록 패널) */
  playlist?: { id: string; name: string; position: number; total: number; items: NeighborMedia[] };
}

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
  const time = typeof t === "string" && /^\d+$/.test(t) ? formatDuration(Number(t)) : "";
  const description = time ? `${time}부터 이 장면을 감상하세요.` : "미디어 아카이브에서 이 영상을 감상하세요.";
  const thumb = getThumbnailSrc(id, media.thumbnailPath);
  return {
    title: media.title,
    metadataBase,
    openGraph: { title, description, images: thumb && (metadataBase || /^https?:\/\//i.test(thumb)) ? [thumb] : undefined },
  };
}

const pick = (m?: NeighborMedia): NeighborMedia | null =>
  m ? { id: m.id, title: m.title, thumbnailPath: m.thumbnailPath } : null;

// ?list=재생목록 id 로 들어오면 재생목록 순서로 앞뒤 영상을 찾는다 (본인 재생목록만)
async function getPlaylistContext(id: string, playlistId: string, user: SessionUser | null): Promise<PlayContext | null> {
  if (!user) return null;
  const playlist = await prisma.playlist.findUnique({
    where: { id: playlistId },
    include: { items: { where: { media: visibleMediaWhere(user) }, orderBy: { position: "asc" }, include: { media: { select: { id: true, title: true, thumbnailPath: true } } } } },
  });
  if (!playlist || playlist.userId !== user.id) return null;
  const list = playlist.items.map(i => i.media);
  const index = list.findIndex(m => m.id === id);
  if (index < 0) return null;
  return {
    prevMedia: pick(list[index - 1]),
    nextMedia: pick(list[index + 1]),
    listQuery: `?list=${playlist.id}`,
    queue: list,
    back: { href: `/playlists/${playlist.id}`, label: "재생목록으로" },
    playlist: { id: playlist.id, name: playlist.name, position: index + 1, total: list.length, items: list },
  };
}

// 라이브러리 전체 (보이는 영상만). 이전/다음 영상 순서와 "비슷한 영상"에 함께 쓴다
async function getLibraryMedia(userState: UserMediaState, user: SessionUser | null) {
  const all = await prisma.media.findMany({
    where: visibleMediaWhere(user),
    select: {
      id: true, title: true, thumbnailPath: true, memo: true, createdAt: true, recordedAt: true, viewCount: true,
      durationSec: true, fileSize: true, height: true, userId: true, isHidden: true, sourceUrl: true, type: true,
      person: { select: { id: true, name: true, profileImage: true } },
      tags: { select: { tagId: true, tag: { select: { name: true } } } },
      markers: { select: { label: true, startSec: true }, orderBy: { startSec: "asc" } },
    },
  });
  return all.map(m => ({
    ...m,
    isFavorite: userState.favorites.has(m.id),
    ...(user && { watchState: watchState(userState.progress.get(m.id)) }),
  }));
}

type LibraryMedia = Awaited<ReturnType<typeof getLibraryMedia>>[number];

// 라이브러리에서 보던 검색·필터·정렬 순서 기준으로 앞뒤 영상을 찾는다.
// 현재 영상이 그 목록에 없으면(주소를 직접 연 경우 등) 전체 목록 기본 순서로 찾는다.
function getLibraryContext(id: string, searchParams: SearchParamsRecord, all: LibraryMedia[]): PlayContext {
  let filter = parseLibraryFilter(searchParams);
  let list = filterAndSortMedia(all, filter);
  let index = list.findIndex(m => m.id === id);
  if (index < 0) {
    filter = EMPTY_FILTER;
    list = filterAndSortMedia(all, filter);
    index = list.findIndex(m => m.id === id);
  }

  const fromLibrary = searchParams.from === "library";
  const listQuery = toLibraryQuery(filter, fromLibrary ? { from: "library" } : {});
  return {
    prevMedia: index > 0 ? pick(list[index - 1]) : null,
    nextMedia: index >= 0 ? pick(list[index + 1]) : null,
    listQuery,
    queue: list.map(m => pick(m)!),
    back: { href: `${fromLibrary ? "/library" : "/"}${toLibraryQuery(filter)}`, label: fromLibrary ? "보관함으로" : "둘러보기로" },
  };
}

// 하단 "이어서 보기" 카드 (이전/다음 공용)
function UpNextCard({ media, direction, listQuery }: { media: NeighborMedia; direction: "prev" | "next"; listQuery: string }) {
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const isNext = direction === "next";
  return (
    <Link href={`/play/${media.id}${listQuery}`} className={`up-next-card${isNext ? " is-next" : ""}`} title={media.title}>
      <span className="up-next-thumb">
        {thumb ? (
          <Image src={thumb} alt="" fill unoptimized />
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
  const { id } = await params;

  const media = await getMedia(id);
  if (!media) notFound();

  const [query, user] = await Promise.all([searchParams, getSessionUser()]);
  const userState = await getUserMediaState(user?.id ?? null);
  const libraryMedia = await getLibraryMedia(userState, user);
  const playlistId = typeof query.list === "string" ? query.list : "";
  const context =
    (playlistId && await getPlaylistContext(id, playlistId, user)) ||
    getLibraryContext(id, query, libraryMedia);
  const { prevMedia, nextMedia, listQuery } = context;
  const similarMedia = pickSimilarMedia(media, libraryMedia);
  const markers = await getMarkers(media.id);
  const outfits = await getOutfits(media.id);
  const outfitStatus = outfitAnalysisStatus();
  // 검색 결과의 장면 링크(?t=초)로 들어오면 그 시각부터 재생
  const requestedTime = typeof query.t === "string" && query.t.trim() ? Number(query.t) : NaN;
  const startAt = Number.isFinite(requestedTime) && requestedTime >= 0 ? requestedTime : undefined;
  const otherStage = media.type === "VIDEO"
    ? relatedStages(media, libraryMedia.filter(item => item.type === "VIDEO"))[0]
    : undefined;
  const otherStageLabel = otherStage && (featuredMusic(otherStage.title, otherStage.memo).stage || otherStage.title);

  const canEdit = canEditMedia(user, media);
  const fileExists = Boolean(media.filePath) && fs.existsSync(resolveMediaPath(media.filePath));

  if (!fileExists) {
    if (media.sourceUrl) redirect(media.sourceUrl);
    return (
      <div className="empty-state">
        <div className="empty-state-icon is-danger">
          <Icon name="alertTriangle" size={28} />
        </div>
        <h1 className="empty-state-title">파일을 찾을 수 없습니다</h1>
        <p className="empty-state-desc">파일을 찾을 수 없고 원본 URL도 없습니다. 파일 경로를 확인해 주세요.</p>
        <div className="empty-state-actions">
          {canEdit && (
            <Link href={`/edit/${media.id}`} className="btn btn-primary">
              <Icon name="pencil" size={16} />
              파일 경로 수정
            </Link>
          )}
          <Link href="/" className="btn btn-secondary">라이브러리로 이동</Link>
        </div>
      </div>
    );
  }

  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  // 자동 번역 자막(-auto)은 플레이어가 만들어지는 대로 따로 받아 넣으므로 파일 트랙에서는 뺀다 (components/useAutoSubtitles.ts)
  const subtitles = findSubtitleFiles(media.filePath).filter(s => !s.lang.toLowerCase().endsWith("-auto")).map(s => ({
    lang: s.lang,
    label: s.label,
    src: `/api/stream?id=${media.id}&type=sub&lang=${encodeURIComponent(s.lang)}`,
  }));
  const duration = formatDuration(media.durationSec);
  const resolution = formatResolution(media.height);
  const recordedDate = formatMediaDate(media.recordedAt);

  return (
    <div className="play-page">
      {/* 9번: 세션당 1회 조회수 증가 */}
      <ViewCounter mediaId={id} />

      {/* 상단 네비게이션: 뒤로가기 및 이전/다음 영상 */}
      <div className="play-topbar">
        <Link href={context.back.href} className="back-link">
          <Icon name="arrowLeft" size={17} />
          {context.back.label}
        </Link>
        {context.playlist && (
          <span className="play-playlist-label">
            <Icon name="listVideo" size={15} />
            {context.playlist.name} · {context.playlist.position}/{context.playlist.total}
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
      </div>

      {/* 비디오 플레이어 (썸네일 기반 은은한 배경광 + 음소거 해제 버튼) */}
      <div className="play-stage">
        {thumb && (
          <div className="play-stage-glow" style={{ backgroundImage: `url(${JSON.stringify(thumb)})` }} aria-hidden="true" />
        )}
        <PersistentPlayerSlot
          key={media.id}
          mediaId={media.id}
          title={media.title}
          src={`/api/stream?id=${media.id}&type=video`}
          poster={thumb ?? undefined}
          subtitles={subtitles}
          lyrics={media.lyrics}
          lyricsOffsetMs={media.lyricsOffsetMs}
          canEditLyrics={Boolean(canEdit)}
          resumeFrom={resumePosition(userState.progress.get(media.id))}
          trackProgress={Boolean(user)}
          next={nextMedia ? { href: `/play/${nextMedia.id}${listQuery}`, title: nextMedia.title } : null}
          queue={{ items: context.queue.map(({ id, title, thumbnailPath }) => ({ id, title, poster: getThumbnailSrc(id, thumbnailPath) ?? undefined })), listQuery }}
          autoSubtitles={{ available: autoSubtitlesAvailable(), canStart: Boolean(canEdit), status: autoSubtitleInfo(media, Infinity).status }}
          markers={markers.segments}
          chapters={markers.chapters}
          canEditMarkers={Boolean(canEdit)}
          preview={getPreviewInfo(media)}
          lowQualityReady={hasLowQuality(media.filePath)}
          originalQuality={resolution}
          startAt={startAt}
          shareScene={media.isHidden ? undefined : { title: sceneTitle(media), origin: publicShareOrigin() }}
          outfits={outfits}
          outfitArtist={media.person?.name ?? ""}
          outfitAiConfigured={outfitStatus.aiConfigured}
          outfitWebConfigured={outfitStatus.webConfigured}
          outfitSourceConfigured={outfitStatus.sourceConfigured}
        />
      </div>

      <h1 className="play-title">{media.title}</h1>
      {media.isHidden && <p className="secret-media-notice"><Icon name="lock" size={16} />시크릿 영상 · 등록자와 관리자만 볼 수 있습니다</p>}

      {/* 3번: 메타정보 */}
      <div className="play-meta-row">
        <div className="play-meta">
          {media.person && (
            <Link href={`/persons/${media.person.id}`} className="play-person" title={`${media.person.name} 인물 페이지`}>
              <PersonAvatar person={media.person} />
              {media.person.name}
            </Link>
          )}
          {recordedDate && (
            <span className="meta-item">
              <Icon name="calendar" size={15} />
              {recordedDate}
            </span>
          )}
          <span className="meta-item">
            <Icon name="eye" size={15} />
            조회 {media.viewCount.toLocaleString()}회
          </span>
          {duration && (
            <span className="meta-item">
              <Icon name="clock" size={15} />
              {duration}
            </span>
          )}
          {(resolution || media.fileSize) && (
            <span className="meta-item">
              <Icon name="hardDrive" size={15} />
              {[resolution, media.fileSize ? formatFileSize(media.fileSize) : ""].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
        <div className="play-actions">
          {canEdit && !media.lyrics && <Link href={`/edit/${media.id}#edit-lyrics-title`} className="btn btn-secondary btn-sm"><Icon name="captions" size={15} />가사 등록</Link>}
          {canEdit && <MediaVisibilityButton mediaId={media.id} isHidden={media.isHidden} leavePage />}
          <FavoriteButton mediaId={media.id} initialFavorite={userState.favorites.has(media.id)} />
          <AddToPlaylist mediaId={media.id} />
          {media.sourceUrl && (
            <a href={media.sourceUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              <Icon name="externalLink" size={15} />
              원본 보기
            </a>
          )}
          {canEdit && (
            <Link href={`/edit/${media.id}`} className="btn btn-secondary btn-sm">
              <Icon name="pencil" size={15} />
              수정
            </Link>
          )}
        </div>
      </div>

      {otherStage && <section className="play-stage-compare card card-body" aria-label="같은 곡의 다른 무대">
        <div><strong>같은 곡, 다른 무대</strong><p>{otherStageLabel}</p></div>
        <Link className="btn btn-secondary" href={stageCompareHref(media.id, otherStage.id, startAt ?? highlightStart(media.durationSec))}>
          <Icon name="play" size={16} />두 무대 함께 보기
        </Link>
      </section>}

      {context.playlist && (
        <PlaylistPanel id={context.playlist.id} name={context.playlist.name} currentId={media.id} items={context.playlist.items} />
      )}

      {similarMedia.length > 0 && <MediaRow kind="related" title="이어서 볼 만한 영상" items={similarMedia} />}

      <section className="card play-details" aria-label="영상 정보">
        {media.tags.length > 0 && (
          <div className="tag-list">
            {media.tags.map(mt => (
              <Link key={mt.tagId} href={`/?tag=${encodeURIComponent(mt.tag.name)}`} className="badge badge-link">#{mt.tag.name}</Link>
            ))}
          </div>
        )}
        {media.memo && <CollapsibleText text={media.memo} className="play-memo" />}
        <div className="play-save">
          <SaveMediaAs mediaId={media.id} title={media.title} filePath={media.filePath} />
        </div>
      </section>

      {/* 하단 네비게이션: 다음/이전 영상 이동 */}
      {(prevMedia || nextMedia) && (
        <nav className="up-next" aria-label="이어서 보기">
          {prevMedia ? <UpNextCard media={prevMedia} direction="prev" listQuery={listQuery} /> : <div />}
          {nextMedia ? <UpNextCard media={nextMedia} direction="next" listQuery={listQuery} /> : <div />}
        </nav>
      )}

      <CommentSection mediaId={id} />
    </div>
  );
}
