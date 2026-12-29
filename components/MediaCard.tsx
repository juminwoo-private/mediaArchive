"use client";

import { memo, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import { useRouter } from "next/navigation";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import WatchedButton from "@/components/WatchedButton";
import WatchLaterButton from "@/components/WatchLaterButton";
import { getThumbnailSrc } from "@/lib/media-url";
import { useQualityCover } from "@/lib/use-quality-cover";
import type { UnavailableMedia } from "@/lib/use-media-availability";
import { displayTitle, formatAddedAgo, formatDuration, formatMediaDate, formatStampDate } from "@/lib/format-media";
import { featuredMusic, shortCardTitle } from "@/lib/featured-caption";
import type { SceneMarker, WatchState } from "@/lib/media-filter";
import { MOTION_OK, PHONE_WIDTH, useMediaQuery } from "@/lib/use-media-query";
import MediaVisibilityButton from "@/components/MediaVisibilityButton";
import PersonAvatar from "@/components/PersonAvatar";
import SceneMatchLink from "@/components/SceneMatchLink";
import StickerTags from "@/components/StickerTags";
import MediaCardDetails, { useMediaCardDetails } from "@/components/MediaCardDetails";
import styles from "./MediaCard.module.css";

// 카드 높이를 일정하게 유지하기 위해 태그는 일부만 보여주고 나머지는 +N으로 표시
const MAX_VISIBLE_TAGS = 3;
const VIDEO_TYPE_TAGS = new Set([
  "직캠", "페이스캠", "fancam", "facecam", "라이브", "live", "mv", "m/v", "뮤비", "뮤직비디오", "musicvideo",
]);
const WATCH_LABELS: Record<WatchState, string> = { unwatched: "안 봄", watching: "보는 중", watched: "다 봄" };

interface MediaCardProps {
  media: {
    id: string;
    title: string;
    memo?: string | null;
    userId?: string | null;
    isHidden?: boolean;
    isExternal?: boolean;
    fileAvailability?: UnavailableMedia;
    isNas?: boolean;
    backupComplete?: boolean;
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
    watchLater?: boolean;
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
  /** 첫 화면 핵심 LCP 카드에 높은 네트워크 우선순위를 부여 */
  priority?: boolean;
  /** 지난 방문 이후 추가된 영상 */
  isNew?: boolean;
  /** "새로 추가한 영상" 줄: 아래 줄에 "3일 전 추가"를 보여 준다 */
  showAdded?: boolean;
  /** 홈에서는 추가 정보와 관리 동작을 상세 창으로 옮긴다. */
  variant?: "library" | "feed" | "home";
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
  /** 휴대폰 폭에서 짧은 제목(곡명 또는 날짜·방송 정보를 뗀 제목)을 쓴다. 칸이 아주 좁은 바인더 보기용 */
  phoneShortTitle?: boolean;
}

function MediaCard({ media, eager = false, priority = false, isNew = false, showAdded = false, variant = "library", listQuery = "", selectMode = false, selected = false, onToggleSelect, matchedMarker, albumEdge, onCoverLoad, rank, cleanTitle = false, borderless = false, phoneShortTitle = false }: MediaCardProps) {
  const router = useRouter();
  const session = useSession();
  const canEdit = session?.role === "ADMIN" || (!!media.userId && media.userId === session?.id);
  const inFeed = variant !== "library";
  const compact = variant === "home";
  // 썸네일 그림 자체가 세로면 잘라 내지 않고 가로 틀 안에 통째로 보여 준다 (카드 높이는 가로 카드와 같게)
  const [portrait, setPortrait] = useState(false);
  // 영상이 세로인지는 DB의 원본 크기로 판단 (유튜브 썸네일은 세로 영상도 16:9 그림이라 그림 크기로는 알 수 없음)
  const vertical = !!media.width && !!media.height && media.height > media.width;
  const motionOk = useMediaQuery(MOTION_OK);
  const detailsId = useId();
  const {
    anchor: detailsAnchor,
    trigger: detailsTrigger,
    panel: detailsPanel,
    open: detailsOpen,
    startHover,
    keepHover,
    endHover,
    touchHandlers,
    close: closeDetails,
    toggle: toggleDetails,
    suppressThumbnailClick,
  } = useMediaCardDetails(selectMode);

  const isExternal = Boolean(media.isExternal);
  const isUhd = Math.min(media.width ?? 0, media.height ?? 0) >= 2160;
  const visibleStatuses = [
    media.fileAvailability && "availability",
    media.isHidden && "hidden",
    media.watchState === "watching" && "watch",
    isNew && "new",
    vertical && "vertical",
    media.watchState === "watched" && "watch",
    isUhd && "uhd",
  ].filter(Boolean).slice(0, compact ? undefined : 2);
  const showVertical = !compact && visibleStatuses.includes("vertical");
  const storageBadge = isExternal ? { kind: "link", icon: "link", label: "링크" } as const
    : media.fileAvailability === "offline" ? { kind: "offline", icon: "alertCircle", label: "저장소 오프라인" } as const
    : media.fileAvailability === "missing" ? { kind: "missing", icon: "alertCircle", label: "파일 없음" } as const
    : media.isNas ? { kind: "nas", icon: "hardDrive", label: "NAS" } as const
    : null;
  const statusHint = compact && (media.fileAvailability || media.isHidden)
    ? [media.fileAvailability && storageBadge?.label, media.isHidden && "시크릿 영상"].filter(Boolean).join(" · ")
    : "";
  const showBackup = media.backupComplete && !media.fileAvailability && !isExternal;


  // 마우스 위치를 --mx/--my로 넘겨 테두리 빛·즐겨찾기 홀로그램이 커서를 따라가게 한다 (한 프레임에 한 번만 계산)
  const lightFrame = useRef(0);
  const lightPoint = useRef({ x: 0, y: 0 });
  const prefetchedPlayRef = useRef<string | null>(null);
  const prefetchedPersonRef = useRef<string | null>(null);
  const [navigating, setNavigating] = useState(false);
  const navigatingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    cancelAnimationFrame(lightFrame.current);
    clearTimeout(navigatingTimer.current);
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
  const personHref = media.person?.id ? `/persons/${media.person.id}` : null;
  const prefetchPlay = () => {
    if (selectMode || prefetchedPlayRef.current === playHref) return;
    prefetchedPlayRef.current = playHref;
    router.prefetch(playHref);
  };
  const prefetchPerson = () => {
    if (selectMode || !personHref || prefetchedPersonRef.current === personHref) return;
    prefetchedPersonRef.current = personHref;
    router.prefetch(personHref);
  };
  const markNavigating = (e: React.MouseEvent) => {
    if (selectMode || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    setNavigating(true);
    clearTimeout(navigatingTimer.current);
    navigatingTimer.current = setTimeout(() => setNavigating(false), 8000);
  };
  const { thumb, inspectCover, failCover } = useQualityCover(media.id, getThumbnailSrc(media.id, media.thumbnailPath), isExternal);
  const tagNames = (media.tags ?? []).map(({ tag }) => tag.name);
  const typeTag = inFeed && !compact ? tagNames.find(name => VIDEO_TYPE_TAGS.has(name.toLowerCase().replace(/\s/g, ""))) : undefined;
  const comments = media._count?.comments ?? 0;
  const showFacts = !compact || detailsOpen;
  const recordedDate = showFacts ? formatMediaDate(media.recordedAt) : "";
  const date = recordedDate || (showFacts ? formatMediaDate(media.createdAt) : "");
  const stamp = compact ? "" : formatStampDate(media.recordedAt) || formatStampDate(media.createdAt);
  const dateLabel = recordedDate ? "촬영일" : "추가일";
  const added = showFacts && showAdded ? formatAddedAgo(media.createdAt) : null;
  const personName = media.person?.name ?? "인물 미상";
  const duration = formatDuration(media.durationSec);
  const music = cleanTitle || inFeed ? featuredMusic(media.title, media.memo) : null;
  const phone = useMediaQuery(PHONE_WIDTH);
  const fullCardTitle = music?.song || displayTitle(media.title);
  // 짧은 제목은 카드 칸에만 쓰고, 상세 창에는 전체 제목을 보인다
  const cardTitle = phoneShortTitle && phone ? shortCardTitle(media.title, media.memo) : fullCardTitle;
  const stageSub = music?.song && music.stage && music.stage !== music.song ? music.stage : "";

  // 선택 모드에서는 카드의 링크 이동을 막고 선택만 바꾼다. 일반 이동 시에는 View Transitions 모핑 이름을 지정한다.
  const handleSelectClick = (e: React.MouseEvent) => {
    if (!selectMode) return;
    e.preventDefault();
    onToggleSelect?.(media.id);
  };

  const handleThumbClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (suppressThumbnailClick(e)) {
      e.preventDefault();
      return;
    }
    if (selectMode) {
      handleSelectClick(e);
      return;
    }
    markNavigating(e);
  };

  const viewCount = (
    <>
      <Icon name="eye" size={13} />
      <span className="sr-only">조회수</span>
      {(media.viewCount || 0).toLocaleString()}
    </>
  );
  const management = showFacts && !selectMode && (canEdit || (session && media.watchState)) && (
    <>
      {media.watchState && <WatchedButton mediaId={media.id} initialWatched={media.watchState === "watched"} />}
      {canEdit && (
        <Link
          href={`/edit/${media.id}`}
          prefetch={false}
          className="glass-icon-btn media-card-edit"
          aria-label={`${media.title} 수정`}
          title="수정 / 삭제"
        >
          <Icon name="pencil" size={15} />
        </Link>
      )}
    </>
  );

  const cardFacts = showFacts && (
    <div className="media-card-facts">
      {storageBadge && !(compact && isExternal) && <span className={styles.storageBadge} data-storage={storageBadge.kind}>
        <Icon name={storageBadge.icon} size={11} />{storageBadge.label}
      </span>}
      {showBackup && <span className={styles.storageBadge} data-storage="backup">
        <Icon name="check" size={11} />백업 완료
      </span>}

      {media.watchState && visibleStatuses.includes("watch") && <span className="media-card-watch-state" data-state={media.watchState}>
        {media.watchState === "watched" && <Icon name="check" size={12} />}
        {WATCH_LABELS[media.watchState]}
      </span>}
      {added && (
        // 서버와 브라우저가 자정을 사이에 두고 그리면 글자가 다를 수 있어 경고를 끈다
        <span className={styles.added} data-fresh={added.fresh ? "" : undefined} title={`${formatMediaDate(media.createdAt)} 추가`} suppressHydrationWarning>
          {added.text}
        </span>
      )}
      {visibleStatuses.includes("uhd") && <span className="badge" title={media.width + " × " + media.height}>4K</span>}
      {visibleStatuses.includes("hidden") && <span className="badge secret-media-badge"><Icon name="lock" size={12} />시크릿 영상</span>}
      <span className={`meta-item ${styles.views}`}>{viewCount}</span>
      {comments > 0 && (
        <span className="meta-item">
          <Icon name="messageCircle" size={13} />
          <span className="sr-only">댓글</span>
          {comments}
        </span>
      )}
    </div>
  );
  const footer = inFeed && management && (
    <div className="media-card-footer">
      {management}
      {canEdit && <MediaVisibilityButton iconOnly mediaId={media.id} isHidden={media.isHidden} />}
    </div>
  );

  return (<>
    <article
      ref={detailsAnchor}
      className={`media-card ${styles.card}${inFeed ? ` ${styles.feed}` : ""}${borderless ? ` ${styles.borderless}` : ""}${rank !== undefined ? ` ${styles.ranked}` : ""}${selectMode ? " is-selectable" : ""}${selected ? " is-selected" : ""}${navigating ? ` ${styles.navigating}` : ""}`}
      data-watch-state={media.watchState}
      data-favorite={compact && media.isFavorite ? true : undefined}
      data-compact-card={compact || undefined}
      data-album-edge={albumEdge}
      data-vertical={showVertical ? "" : undefined}
      aria-busy={navigating || undefined}
      onPointerMove={trackLight}
    >
      {/* 썸네일 링크는 제목 링크와 목적지가 같으므로 탭 순서에서 제외 */}
      <Link
        href={playHref}
        prefetch={false}
        className={`media-card-thumb${portrait ? " is-portrait" : ""}${selectMode ? "" : ` ${styles.detailTriggerThumb}`}`}
        tabIndex={-1}
        aria-hidden="true"
        {...touchHandlers}
        onPointerDown={e => {
          touchHandlers.onPointerDown(e);
          prefetchPlay();
        }}
        onPointerEnter={e => {
          startHover(e);
          if (e.pointerType === "mouse") prefetchPlay();
        }}
        onPointerLeave={endHover}
        onClick={handleThumbClick}
      >
        {thumb ? (
          <>
            {portrait && <ResponsiveThumbnail src={thumb} alt="" densityVariants decoding="async" className="media-card-img-backdrop" />}
            <ResponsiveThumbnail
              src={thumb}
              alt=""
              densityVariants
              decoding="async"
              className="media-card-img"
              loading={eager || priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              onLoad={e => {
                setPortrait(e.currentTarget.naturalHeight > e.currentTarget.naturalWidth);
                inspectCover(e.currentTarget);
                onCoverLoad?.(thumb, e.currentTarget);
              }}
              onError={failCover}
            />
          </>
        ) : (
          <span className="thumb-placeholder media-card-thumb-fallback">
            <Icon name="film" size={32} strokeWidth={1.5} />
            <span>썸네일 없음</span>
          </span>
        )}
        {rank !== undefined && <span className={styles.rankBadge} aria-label={`인기 ${rank}위`}>{rank}</span>}
        {showVertical && <span className="media-card-orient">세로</span>}
        <span className="media-card-play-overlay">
          <span className="media-card-play-btn">
            {navigating ? <span className={styles.navigatingSpinner} aria-hidden="true" /> : <Icon name="play" size={18} />}
          </span>
        </span>
        {duration && <span className="media-card-duration">{duration}</span>}
        {!compact && media.progress !== undefined && (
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
          aria-label={`${media.title} ${selected ? "선택 해제" : "선택"}`} title={selected ? "선택 해제" : "선택"}
        >
          <Icon name={selected ? "checkSquare" : "square"} size={18} />
        </button>
      ) : !compact && (
        <>
          <FavoriteButton mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} variant="card" />
          {!inFeed && management}
        </>
      )}
      {!selectMode && media.watchLater !== undefined && (
        <WatchLaterButton mediaId={media.id} initialSaved={media.watchLater} card />
      )}

      <div className="media-card-body">
        <div className={styles.titleRow}>
          <Link
            href={playHref}
            prefetch={false}
            className="media-card-title-link"
            onPointerDown={prefetchPlay}
            onMouseEnter={prefetchPlay}
            onClick={e => {
              if (selectMode) {
                handleSelectClick(e);
                return;
              }
              markNavigating(e);
            }}
          >
            <h3 className="media-card-title" title={media.title}>{cardTitle}</h3>
          </Link>
          {!selectMode && (
            <button
              type="button"
              className={styles.detailToggle}
              ref={detailsTrigger}
              aria-label={[cardTitle, statusHint, "상세 정보"].filter(Boolean).join(" ")}
              aria-haspopup="dialog"
              aria-expanded={Boolean(detailsOpen)}
              aria-controls={detailsOpen ? detailsId : undefined}
              title={statusHint || "상세 정보"}
              onClick={toggleDetails}
            >
              <Icon name={statusHint ? media.fileAvailability ? "alertCircle" : "lock" : "info"} size={17} />
            </button>
          )}
        </div>
        {!compact && stageSub && <p className={styles.stageSub} title={stageSub}>{stageSub}</p>}
        <span className="media-card-person">
          {media.person && personHref && !selectMode ? (
            <Link
              href={personHref}
              prefetch={false}
              className="media-card-person-link"
              title={`${personName} 인물 페이지`}
              onPointerDown={prefetchPerson}
              onMouseEnter={prefetchPerson}
            >
              <PersonAvatar person={media.person} className="avatar avatar-xs" />
              <span className="media-card-person-name">{personName}</span>
            </Link>
          ) : (
            <>
              <PersonAvatar person={media.person ?? { name: personName }} className="avatar avatar-xs" />
              <span className="media-card-person-name">{personName}</span>
            </>
          )}
          {!compact && visibleStatuses.includes("new") && <span className="new-badge">NEW</span>}
          {stamp && (
            <span className={styles.dateStamp} title={`${dateLabel} ${date}`}>
              <span className="sr-only">{dateLabel} {date}</span>
              <span aria-hidden="true">{stamp}</span>
            </span>
          )}
        </span>

        {matchedMarker && !selectMode && <SceneMatchLink mediaId={media.id} listQuery={listQuery} marker={matchedMarker} />}

        {!compact && <>
          {cardFacts}
          <div className="media-card-meta">
            {inFeed
              ? typeTag && <StickerTags names={[typeTag]} max={1} />
              : <StickerTags className="media-card-tags" names={tagNames} max={MAX_VISIBLE_TAGS} />}
          </div>
          {footer}
        </>}
      </div>
    </article>
    {detailsOpen && (
      <MediaCardDetails
        id={detailsId}
        anchor={detailsAnchor}
        trigger={detailsTrigger}
        panel={detailsPanel}
        open={detailsOpen}
        close={closeDetails}
        keepHover={keepHover}
        endHover={endHover}
        media={media}
        playHref={playHref}
        thumbnailSrc={thumb}
        portrait={portrait}
        vertical={vertical}
        cardTitle={fullCardTitle}
        stage={stageSub}
        date={date}
        dateLabel={dateLabel}
        duration={duration}
        tags={tagNames}
        motionOk={motionOk && !media.fileAvailability}
      >
        {compact && <div className={styles.detailExtras}>
          {cardFacts}
          {footer}
        </div>}
      </MediaCardDetails>
    )}
  </>);
}

export default memo(MediaCard);
