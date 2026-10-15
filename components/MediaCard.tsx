"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import WatchedButton from "@/components/WatchedButton";
import PreviewVideo from "@/components/PreviewVideo";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration, formatMediaDate } from "@/lib/format-media";
import type { SceneMarker, WatchState } from "@/lib/media-filter";
import { HOVER_PREVIEW_OK, useMediaQuery } from "@/lib/use-media-query";
import MediaVisibilityButton from "@/components/MediaVisibilityButton";
import PersonAvatar from "@/components/PersonAvatar";
import SceneMatchLink from "@/components/SceneMatchLink";

// 카드 높이를 일정하게 유지하기 위해 태그는 일부만 보여주고 나머지는 +N으로 표시
const MAX_VISIBLE_TAGS = 3;
// 마우스를 잠깐 스치기만 할 때는 영상을 불러오지 않도록 잠시 기다린 뒤 미리보기 시작
const PREVIEW_DELAY_MS = 450;

interface MediaCardProps {
  media: {
    id: string;
    title: string;
    userId?: string | null;
    isHidden?: boolean;
    thumbnailPath?: string | null;
    sourceUrl?: string | null;
    createdAt: string | Date;
    recordedAt?: string | Date | null;
    viewCount: number;
    durationSec?: number | null;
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
  /** 재생 화면에 넘길 목록 조건(쿼리스트링). 이전/다음 영상이 보던 목록 순서를 따르게 한다 */
  listQuery?: string;
  /** 여러 개 선택 모드: 카드를 누르면 재생 대신 선택/해제 */
  selectMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  /** 검색어와 맞은 구간·챕터. 있으면 제목 아래 "그 장면부터 재생" 링크 */
  matchedMarker?: SceneMarker;
}

export default function MediaCard({ media, eager = false, isNew = false, listQuery = "", selectMode = false, selected = false, onToggleSelect, matchedMarker }: MediaCardProps) {
  const session = useSession();
  const canEdit = session?.role === "ADMIN" || (!!media.userId && media.userId === session?.id);
  const [thumbFailed, setThumbFailed] = useState(false);
  const canPreview = useMediaQuery(HOVER_PREVIEW_OK);
  const [previewing, setPreviewing] = useState(false);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const startPreview = () => {
    if (!canPreview || selectMode) return;
    previewTimer.current = setTimeout(() => setPreviewing(true), PREVIEW_DELAY_MS);
  };
  const stopPreview = () => {
    clearTimeout(previewTimer.current);
    setPreviewing(false);
  };

  const playHref = `/play/${media.id}${listQuery}`;
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const tags = media.tags ?? [];
  const comments = media._count?.comments ?? 0;
  const recordedDate = formatMediaDate(media.recordedAt);
  const date = recordedDate || formatMediaDate(media.createdAt);
  const personName = media.person?.name ?? "인물 미상";
  const duration = formatDuration(media.durationSec);

  // 선택 모드에서는 카드의 링크 이동을 막고 선택만 바꾼다
  const handleSelectClick = (e: React.MouseEvent) => {
    if (!selectMode) return;
    e.preventDefault();
    onToggleSelect?.(media.id);
  };

  return (
    <article
      className={`media-card${selectMode ? " is-selectable" : ""}${selected ? " is-selected" : ""}`}
      onMouseEnter={startPreview}
      onMouseLeave={stopPreview}
    >
      {/* 썸네일 링크는 제목 링크와 목적지가 같으므로 탭 순서에서 제외 */}
      <Link href={playHref} className="media-card-thumb" tabIndex={-1} aria-hidden="true" onClick={handleSelectClick}>
        {thumb && !thumbFailed ? (
          <Image
            src={thumb}
            alt=""
            fill
            className="media-card-img"
            unoptimized
            loading={eager ? "eager" : "lazy"}
            onError={() => setThumbFailed(true)}
          />
        ) : (
          <span className="thumb-placeholder">
            <Icon name="film" size={32} strokeWidth={1.5} />
          </span>
        )}
        {previewing && <PreviewVideo mediaId={media.id} durationSec={media.durationSec} />}
        <span className="media-card-play-overlay">
          <span className="media-card-play-btn">
            <Icon name="play" size={18} />
          </span>
        </span>
        {duration && <span className="media-card-duration">{duration}</span>}
        <span className="media-card-pill-views">
          <Icon name="eye" size={13} />
          {(media.viewCount || 0).toLocaleString()}
        </span>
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
      )}

      <div className="media-card-body">
        {media.isHidden && <span className="badge secret-media-badge"><Icon name="lock" size={12} />시크릿 영상</span>}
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
        </span>

        <Link href={playHref} className="media-card-title-link" onClick={handleSelectClick}>
          <h3 className="media-card-title" title={media.title}>{displayTitle(media.title)}</h3>
        </Link>
        {matchedMarker && !selectMode && <SceneMatchLink mediaId={media.id} listQuery={listQuery} marker={matchedMarker} />}

        {/* 날짜·태그·댓글은 한 줄 보조 정보로 */}
        <div className="media-card-meta">
          {date && <span className="meta-item" title={recordedDate ? "촬영일" : "추가일"}>
            <Icon name="calendar" size={13} />
            {!recordedDate && "추가 "}
            {date}
          </span>}
          {tags.length > 0 && (
            <span className="media-card-tags" title={tags.map(mt => `#${mt.tag.name}`).join(" ")}>
              {tags.slice(0, MAX_VISIBLE_TAGS).map(mt => `#${mt.tag.name}`).join(" ")}
              {tags.length > MAX_VISIBLE_TAGS && ` +${tags.length - MAX_VISIBLE_TAGS}`}
            </span>
          )}
          {comments > 0 && (
            <span className="meta-item">
              <Icon name="messageCircle" size={13} />
              <span className="sr-only">댓글</span>
              {comments}
            </span>
          )}
        </div>

        {canEdit && !selectMode && (
          <div className="media-card-footer">
            <MediaVisibilityButton mediaId={media.id} isHidden={media.isHidden} />
          </div>
        )}
      </div>
    </article>
  );
}
