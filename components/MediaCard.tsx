"use client";

import { memo, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import WatchedButton from "@/components/WatchedButton";
import PreviewVideo from "@/components/PreviewVideo";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatAddedAgo, formatDuration, formatMediaDate, formatStampDate } from "@/lib/format-media";
import { featuredMusic } from "@/lib/featured-caption";
import type { SceneMarker, WatchState } from "@/lib/media-filter";
import { HOVER_PREVIEW_OK, MOTION_OK, useMediaQuery } from "@/lib/use-media-query";
import MediaVisibilityButton from "@/components/MediaVisibilityButton";
import PersonAvatar from "@/components/PersonAvatar";
import SceneMatchLink from "@/components/SceneMatchLink";
import StickerTags from "@/components/StickerTags";
import styles from "./MediaCard.module.css";

// 카드 높이를 일정하게 유지하기 위해 태그는 일부만 보여주고 나머지는 +N으로 표시
const MAX_VISIBLE_TAGS = 3;
const VIDEO_TYPE_TAGS = new Set([
  "직캠", "페이스캠", "fancam", "facecam", "라이브", "live", "mv", "m/v", "뮤비", "뮤직비디오", "musicvideo",
]);
const WATCH_LABELS: Record<WatchState, string> = { unwatched: "안 봄", watching: "보는 중", watched: "다 봄" };
// 마우스를 잠깐 스치기만 할 때는 영상을 불러오지 않도록 잠시 기다린 뒤 미리보기 시작
const PREVIEW_DELAY_MS = 450;

interface MediaCardProps {
  media: {
    id: string;
    title: string;
    memo?: string | null;
    userId?: string | null;
    isHidden?: boolean;
    isExternal?: boolean;
    thumbnailPath?: string | null;
    sourceUrl?: string | null;
    createdAt: string | Date;
    recordedAt?: string | Date | null;
    viewCount: number;
    durationSec?: number | null;
    /** 영상 원본 크기. 세로 영상 표시에 쓴다 */
    width?: number | null;
    height?: number | null;
    isFavorite?: boolean;
    /** 시청 진행률(0~1). 이어볼 영상에만 있음 */
    progress?: number;
    /** 로그인 사용자의 시청 상태. 있으면 "다 봄" 버튼을 보여 준다 */
    watchState?: WatchState;
    person?: { id?: string; name: string; profileImage?: string | null } | null;
    tags?: { tagId: string; tag: { name: string } }[];
    _count?: { comments: number };
  };
  /** 화면 첫 줄 카드처럼 바로 보이는 썸네일은 지연 로딩하지 않음 */
  eager?: boolean;
  /** 지난 방문 이후 추가된 영상 */
  isNew?: boolean;
  /** "새로 추가한 영상" 줄: 아래 줄에 "3일 전 추가"를 보여 준다 */
  showAdded?: boolean;
  /** 홈 피드 가로 줄에서는 영상 중심의 간결한 카드 사용 */
  variant?: "library" | "feed";
  /** 재생 화면에 넘길 목록 조건(쿼리스트링). 이전/다음 영상이 보던 목록 순서를 따르게 한다 */
  listQuery?: string;
  /** 여러 개 선택 모드: 카드를 누르면 재생 대신 선택/해제 */
  selectMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  /** 검색어와 맞은 구간·챕터. 있으면 제목 아래 "그 장면부터 재생" 링크 */
  matchedMarker?: SceneMarker;
  albumEdge?: "start" | "middle" | "end";
  onCoverLoad?: (src: string, image: HTMLImageElement) => void;
  /** 인기 순위 배지 (1~4 등) */
  rank?: number;
  /** 유튜브 원제에서 곡명을 분리해 제목을 정리 */
  cleanTitle?: boolean;
  /** 외곽 박스·테두리를 제거한 갤러리형 카드 */
  borderless?: boolean;
}

function MediaCard({ media, eager = false, isNew = false, showAdded = false, variant = "library", listQuery = "", selectMode = false, selected = false, onToggleSelect, matchedMarker, albumEdge, onCoverLoad, rank, cleanTitle = false, borderless = false }: MediaCardProps) {
  const session = useSession();
  const canEdit = session?.role === "ADMIN" || (!!media.userId && media.userId === session?.id);
  const inFeed = variant === "feed";
  const [thumbFailed, setThumbFailed] = useState(false);
  // 썸네일 그림 자체가 세로면 잘라 내지 않고 가로 틀 안에 통째로 보여 준다 (카드 높이는 가로 카드와 같게)
  const [portrait, setPortrait] = useState(false);
  // 영상이 세로인지는 DB의 원본 크기로 판단 (유튜브 썸네일은 세로 영상도 16:9 그림이라 그림 크기로는 알 수 없음)
  const vertical = !!media.width && !!media.height && media.height > media.width;
  const canPreview = useMediaQuery(HOVER_PREVIEW_OK);
  const motionOk = useMediaQuery(MOTION_OK);
  const [previewing, setPreviewing] = useState(false);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const isExternal = Boolean(media.isExternal);
  const startPreview = () => {
    if (!canPreview || selectMode || isExternal) return;
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => setPreviewing(true), PREVIEW_DELAY_MS);
  };
  const stopPreview = () => {
    if (previewTimer.current) {
      clearTimeout(previewTimer.current);
      previewTimer.current = undefined;
    }
    setPreviewing(false);
  };

  // 마우스 위치를 --mx/--my로 넘겨 테두리 빛·즐겨찾기 홀로그램이 커서를 따라가게 한다 (한 프레임에 한 번만 계산)
  const lightFrame = useRef(0);
  const lightPoint = useRef({ x: 0, y: 0 });
  useEffect(() => () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    cancelAnimationFrame(lightFrame.current);
  }, []);
  const trackLight = (event: React.PointerEvent<HTMLElement>) => {
    if (!motionOk || event.pointerType !== "mouse") return;
    lightPoint.current = { x: event.clientX, y: event.clientY };
    if (lightFrame.current) return;
    const card = event.currentTarget;
    lightFrame.current = requestAnimationFrame(() => {
      lightFrame.current = 0;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      card.style.setProperty("--mx", `${((lightPoint.current.x - rect.left) / rect.width) * 100}%`);
      card.style.setProperty("--my", `${((lightPoint.current.y - rect.top) / rect.height) * 100}%`);
    });
  };

  const playHref = `/play/${media.id}${listQuery}`;
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const tagNames = (media.tags ?? []).map(({ tag }) => tag.name);
  const typeTag = inFeed ? tagNames.find(name => VIDEO_TYPE_TAGS.has(name.toLowerCase().replace(/\s/g, ""))) : undefined;
  const comments = media._count?.comments ?? 0;
  const recordedDate = formatMediaDate(media.recordedAt);
  const date = recordedDate || formatMediaDate(media.createdAt);
  const stamp = formatStampDate(media.recordedAt) || formatStampDate(media.createdAt);
  const dateLabel = recordedDate ? "촬영일" : "추가일";
  const added = showAdded ? formatAddedAgo(media.createdAt) : null;
  const personName = media.person?.name ?? "인물 미상";
  const duration = formatDuration(media.durationSec);
  const music = cleanTitle || inFeed ? featuredMusic(media.title, media.memo) : null;
  const cardTitle = music?.song || displayTitle(media.title);
  const stageSub = music?.song && music.stage && music.stage !== music.song ? music.stage : "";

  // 선택 모드에서는 카드의 링크 이동을 막고 선택만 바꾼다. 일반 이동 시에는 View Transitions 모핑 이름을 지정한다.
  const handleSelectClick = (e: React.MouseEvent) => {
    if (!selectMode) return;
    e.preventDefault();
    onToggleSelect?.(media.id);
  };

  const handleThumbClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (selectMode) handleSelectClick(e);
  };

  const viewCount = (
    <>
      <Icon name="eye" size={13} />
      <span className="sr-only">조회수</span>
      {(media.viewCount || 0).toLocaleString()}
    </>
  );
  const management = !selectMode && (canEdit || (session && media.watchState)) && (
    <>
      {media.watchState && <WatchedButton mediaId={media.id} initialWatched={media.watchState === "watched"} />}
      {canEdit && (
        <Link
          href={`/edit/${media.id}`}
          className="glass-icon-btn media-card-edit"
          aria-label={`${media.title} 수정`}
          title="수정 / 삭제"
        >
          <Icon name="pencil" size={15} />
        </Link>
      )}
    </>
  );

  return (
    <article
      className={`media-card${inFeed ? ` ${styles.feed}` : ""}${borderless ? ` ${styles.borderless}` : ""}${rank !== undefined ? ` ${styles.ranked}` : ""}${selectMode ? " is-selectable" : ""}${selected ? " is-selected" : ""}`}
      data-album-edge={albumEdge}
      data-vertical={vertical ? "" : undefined}
      onMouseEnter={startPreview}
      onMouseLeave={stopPreview}
      onPointerMove={trackLight}
    >
      {/* 썸네일 링크는 제목 링크와 목적지가 같으므로 탭 순서에서 제외 */}
      <Link href={playHref} className={`media-card-thumb${portrait ? " is-portrait" : ""}`} tabIndex={-1} aria-hidden="true" onClick={handleThumbClick}>
        {thumb && !thumbFailed ? (
          <>
            {portrait && <Image src={thumb} alt="" fill unoptimized sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw" decoding="async" className="media-card-img-backdrop" />}
            <Image
              src={thumb}
              alt=""
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
              decoding="async"
              className="media-card-img"
              unoptimized
              loading={eager ? "eager" : "lazy"}
              onLoad={e => {
                setPortrait(e.currentTarget.naturalHeight > e.currentTarget.naturalWidth);
                onCoverLoad?.(thumb, e.currentTarget);
              }}
              onError={() => setThumbFailed(true)}
            />
          </>
        ) : (
          <span className="thumb-placeholder media-card-thumb-fallback">
            <Icon name="film" size={32} strokeWidth={1.5} />
            <span>썸네일 없음</span>
          </span>
        )}
        {rank !== undefined && <span className={styles.rankBadge} aria-label={`인기 ${rank}위`}>{rank}</span>}
        {vertical && <span className="media-card-orient">세로</span>}
        {isExternal && <span className="media-card-source"><Icon name="link" size={11} />링크</span>}
        {previewing && !isExternal && <PreviewVideo mediaId={media.id} durationSec={media.durationSec} />}
        <span className="media-card-play-overlay">
          <span className="media-card-play-btn">
            <Icon name="play" size={18} />
          </span>
        </span>
        {duration && <span className="media-card-duration">{duration}</span>}
        {media.progress !== undefined && (
          <span className="media-card-progress" aria-hidden="true">
            <span style={{ width: `${Math.round(media.progress * 100)}%` }} />
          </span>
        )}
      </Link>

      {selectMode ? (
        <button
          type="button"
          className={`media-card-check${selected ? " is-checked" : ""}`}
          onClick={() => onToggleSelect?.(media.id)}
          aria-pressed={selected}
          aria-label={`${media.title} ${selected ? "선택 해제" : "선택"}`}
        >
          <Icon name={selected ? "checkSquare" : "square"} size={18} />
        </button>
      ) : (
        <>
          <FavoriteButton mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} variant="card" />
          {!inFeed && management}
        </>
      )}

      <div className="media-card-body">
        <Link href={playHref} className="media-card-title-link" onClick={handleSelectClick}>
          <h3 className="media-card-title" title={media.title}>{cardTitle}</h3>
        </Link>
        {stageSub && <p className={styles.stageSub} title={stageSub}>{stageSub}</p>}
        <span className="media-card-person">
          {media.person?.id && !selectMode ? (
            <Link href={`/persons/${media.person.id}`} className="media-card-person-link" title={`${personName} 인물 페이지`}>
              <PersonAvatar person={media.person} className="avatar avatar-xs" />
              <span className="media-card-person-name">{personName}</span>
            </Link>
          ) : (
            <>
              <PersonAvatar person={media.person ?? { name: personName }} className="avatar avatar-xs" />
              <span className="media-card-person-name">{personName}</span>
            </>
          )}
          {isNew && <span className="new-badge">NEW</span>}
          {stamp && (
            <span className={styles.dateStamp} title={`${dateLabel} ${date}`}>
              <span className="sr-only">{dateLabel} {date}</span>
              <span aria-hidden="true">{stamp}</span>
            </span>
          )}
        </span>

        {matchedMarker && !selectMode && <SceneMatchLink mediaId={media.id} listQuery={listQuery} marker={matchedMarker} />}

        <div className="media-card-facts">
          {media.watchState && <span className="media-card-watch-state" data-state={media.watchState}>
            {media.watchState === "watched" && <Icon name="check" size={12} />}
            {WATCH_LABELS[media.watchState]}
          </span>}
          {added && (
            // 서버와 브라우저가 자정을 사이에 두고 그리면 글자가 다를 수 있어 경고를 끈다
            <span className={styles.added} data-fresh={added.fresh ? "" : undefined} title={`${formatMediaDate(media.createdAt)} 추가`} suppressHydrationWarning>
              {added.text}
            </span>
          )}
          {media.isHidden && <span className="badge secret-media-badge"><Icon name="lock" size={12} />시크릿 영상</span>}
          <span className={`meta-item ${styles.views}`}>{viewCount}</span>
          {comments > 0 && (
            <span className="meta-item">
              <Icon name="messageCircle" size={13} />
              <span className="sr-only">댓글</span>
              {comments}
            </span>
          )}
        </div>

        <div className="media-card-meta">
          {inFeed
            ? typeTag && <StickerTags names={[typeTag]} max={1} />
            : <StickerTags className="media-card-tags" names={tagNames} max={MAX_VISIBLE_TAGS} />}
        </div>

        {inFeed && management && (
          <div className="media-card-footer">
            {management}
            {canEdit && <MediaVisibilityButton mediaId={media.id} isHidden={media.isHidden} />}
          </div>
        )}
      </div>
    </article>
  );
}

export default memo(MediaCard);
