"use client";

import { useEffect, useRef, useState } from "react";
import MediaCard from "@/components/MediaCard";
import Icon, { type IconName } from "@/components/Icon";
import type { HomeRowKind } from "@/lib/home-feed";
import { useDragScroll } from "@/lib/use-drag-scroll";
import { MOTION_OK, useMediaQuery } from "@/lib/use-media-query";

const ROW_ICONS: Record<HomeRowKind, IconName> = {
  latest: "clock",
  person: "user",
  favorites: "heart",
  popular: "eye",
  unwatched: "sparkles",
};

interface MediaRowProps {
  kind: HomeRowKind | "related";
  title: string;
  items: React.ComponentProps<typeof MediaCard>["media"][];
  isNew?: (media: { createdAt: string | Date }) => boolean;
}

/** 홈 가로 줄 (인물 모아보기·즐겨찾기·많이 본·아직 안 본). 마우스로 끌어 좌우 이동 */
export default function MediaRow({ kind, title, items, isNew }: MediaRowProps) {
  const headingId = `row-${kind}`;
  const { dragging, handlers } = useDragScroll();
  const railRef = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const motionOk = useMediaQuery(MOTION_OK);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () => setEdges({
      previous: rail.scrollLeft > 2,
      next: rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 2,
    });
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    rail.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      rail.removeEventListener("scroll", update);
    };
  }, [items]);

  const scroll = (direction: number) => {
    const rail = railRef.current;
    rail?.scrollBy({ left: direction * rail.clientWidth * 0.85, behavior: motionOk ? "smooth" : "auto" });
  };

  return (
    <section className={`media-row media-row-${kind}`} id={kind === "latest" ? "new-videos" : undefined} aria-labelledby={headingId}>
      <div className="collection-section-head">
        <h2 className="section-title" id={headingId}>
          <Icon name={kind === "related" ? "listVideo" : ROW_ICONS[kind]} size={18} />
          {title}
        </h2>
        <div className="collection-rail-controls" aria-label={`${title} 목록 이동`}>
          <button type="button" className="icon-btn" disabled={!edges.previous} onClick={() => scroll(-1)} aria-label={`${title} 이전 영상들`}>
            <Icon name="chevronLeft" size={17} />
          </button>
          <button type="button" className="icon-btn" disabled={!edges.next} onClick={() => scroll(1)} aria-label={`${title} 다음 영상들`}>
            <Icon name="chevronRight" size={17} />
          </button>
        </div>
      </div>
      <ul ref={railRef} className={`media-row-list${dragging ? " is-dragging" : ""}`} {...handlers}>
        {items.map(media => (
          <li key={media.id}>
            <MediaCard media={media} variant={kind === "related" ? "library" : "feed"} isNew={isNew?.(media) ?? false} />
          </li>
        ))}
      </ul>
    </section>
  );
}
