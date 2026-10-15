"use client";

import Link from "next/link";
import Image from "next/image";
import Icon from "@/components/Icon";
import FavoriteButton from "@/components/FavoriteButton";
import PreviewVideo from "@/components/PreviewVideo";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { HOVER_PREVIEW_OK, useMediaQuery } from "@/lib/use-media-query";

interface HomeHeroProps {
  reason?: string | null;
  media: {
    id: string;
    title: string;
    thumbnailPath?: string | null;
    durationSec?: number | null;
    viewCount: number;
    isFavorite?: boolean;
    person?: { name: string } | null;
    tags?: { tagId: string; tag: { name: string } }[];
  };
}

// 배너 메타 줄에 보여줄 태그 수
const HERO_TAGS = 3;

/** 홈 맨 위 "오늘의 추천" — 썸네일 위로 소리 없는 미리보기가 흐른다 */
export default function HomeHero({ media, reason }: HomeHeroProps) {
  const canPreview = useMediaQuery(HOVER_PREVIEW_OK);
  const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
  const duration = formatDuration(media.durationSec);
  const tags = (media.tags ?? []).slice(0, HERO_TAGS).map(mt => `#${mt.tag.name}`).join(" ");

  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero-media" aria-hidden="true">
        {thumb && <Image src={thumb} alt="" fill unoptimized priority className="home-hero-img" />}
        {canPreview && <PreviewVideo mediaId={media.id} durationSec={media.durationSec} />}
      </div>
      <div className="home-hero-body">
        <span className="home-hero-eyebrow">
          <span className="home-hero-rule" aria-hidden="true" />
          오늘의 발견
        </span>
        {media.person && <span className="home-hero-person">{media.person.name}</span>}
        <h2 className="home-hero-title" id="home-hero-title" title={media.title}>{displayTitle(media.title)}</h2>
        <p className="home-hero-meta">
          {[duration, tags].filter(Boolean).join(" · ")}
        </p>
        {reason && <p className="home-hero-reason">{reason}</p>}
        <div className="home-hero-actions">
          <Link href={`/play/${media.id}`} className="btn btn-primary btn-lg">
            <Icon name="play" size={16} />
            지금 보기
          </Link>
          <FavoriteButton mediaId={media.id} initialFavorite={Boolean(media.isFavorite)} />
        </div>
        <Link href="/library" className="home-hero-library-link">전체 영상 둘러보기 <Icon name="chevronRight" size={15} /></Link>
      </div>
    </section>
  );
}
