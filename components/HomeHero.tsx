"use client";

import Link from "next/link";
import Image from "next/image";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import PreviewVideo from "@/components/PreviewVideo";
import StickerTags from "@/components/StickerTags";
import { getThumbnailSrc } from "@/lib/media-url";
import { formatMediaDate, formatDuration } from "@/lib/format-media";
import { featuredCaption } from "@/lib/featured-caption";
import { HOVER_PREVIEW_OK, useMediaQuery } from "@/lib/use-media-query";

interface HomeHeroProps {
  reason?: string | null;
  media: {
    id: string;
    title: string;
    recordedAt?: Date | string | null;
    memo?: string | null;
    thumbnailPath?: string | null;
    durationSec?: number | null;
    viewCount: number;
    isFavorite?: boolean;
    person?: { name: string } | null;
    tags?: { tagId: string; tag: { name: string } }[];
  };
}

// 배너에 보여줄 태그 스티커 수
const HERO_TAGS = 1;

/** 홈 맨 위 "오늘의 한 장" — 살짝 기운 큰 포토카드 위로 소리 없는 미리보기가 흐른다 */
export default function HomeHero({ media, reason }: HomeHeroProps) {
  const canPreview = useMediaQuery(HOVER_PREVIEW_OK);
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const duration = formatDuration(media.durationSec);
  const tags = (media.tags ?? []).map(mt => mt.tag.name);
  const caption = featuredCaption(media.title, media.memo);
  const recordedDate = formatMediaDate(media.recordedAt);
  const photoCaption = [caption.stage, recordedDate && `촬영 ${recordedDate}`].filter(Boolean).join(" · ");

  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero-body">
        <span className="home-hero-eyebrow">
          <span className="home-hero-rule" aria-hidden="true" />
          오늘의 한 장
        </span>
        {media.person && <span className="home-hero-person">{media.person.name}</span>}
        <h2 className="home-hero-title" id="home-hero-title" title={media.title}>{caption.title}</h2>
        {photoCaption && <span className="sr-only">{photoCaption}</span>}
        <div className="home-hero-actions">
          <Link href={`/play/${media.id}`} className="btn btn-primary btn-lg">
            <Icon name="play" size={16} />
            지금 보기
          </Link>
          <FavoriteButton mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} />
        </div>
        {(duration || tags.length > 0) && (
          <div className="home-hero-meta">
            {duration && <span>{duration}</span>}
            <StickerTags names={tags} max={HERO_TAGS} />
          </div>
        )}
        {reason && <p className="home-hero-reason">{reason}</p>}
      </div>
      <Link href={`/play/${media.id}`} className="home-hero-card" tabIndex={-1} aria-hidden="true">
        <span className="home-hero-media">
          {thumb && <Image src={thumb} alt="" fill unoptimized priority className="home-hero-img" />}
          {canPreview && <PreviewVideo mediaId={media.id} durationSec={media.durationSec} />}
        </span>
        {photoCaption && <span className="home-hero-card-caption">{photoCaption}</span>}
      </Link>
    </section>
  );
}
