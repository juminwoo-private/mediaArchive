"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "@/app/providers";
import { useMediaAvailability } from "@/lib/use-media-availability";
import MediaCard from "@/components/MediaCard";
import Icon, { type IconName } from "@/components/Icon";
import type { HomeRowKind } from "@/lib/home-feed";
import { useDragScroll } from "@/lib/use-drag-scroll";
import { MOTION_OK, useMediaQuery } from "@/lib/use-media-query";

type RowKind = HomeRowKind | "recent" | "related";
const ROW_ICONS: Record<RowKind, IconName> = {
  recent: "clock",
  related: "listVideo",
  latest: "clock",
  person: "user",
  favorites: "heart",
  popular: "eye",
  unwatched: "sparkles",
};

const ROW_KICKERS: Record<RowKind, string> = {
  recent: "RECENTLY WATCHED",
  latest: "NEW ARRIVALS",
  person: "ARTIST PICK",
  favorites: "FAVORITES",
  popular: "MOST PLAYED",
  unwatched: "UNWATCHED",
  related: "UP NEXT",
};

interface MediaRowProps {
  kind: RowKind;
  compact?: boolean;
  title: string;
  items: React.ComponentProps<typeof MediaCard>["media"][];
  isNew?: (media: { createdAt: string | Date }) => boolean;
  listQuery?: string;
}

/** 홈 가로 줄 (인물 모아보기·즐겨찾기·많이 본·아직 안 본). 마우스로 끌어 좌우 이동 */
export default function MediaRow({ kind, title, items, isNew, compact = false, listQuery }: MediaRowProps) {
  const headingId = `row-${kind}`;
  const session = useSession();
  const availability = useMediaAvailability(
    kind === "related" ? items.filter(item => !item.isExternal).map(item => item.id) : [],
    session ? `${session.id}:${Boolean(session.secretMode)}` : undefined,
  );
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
        <div className="section-head-stack">
          <span className="section-kicker">{ROW_KICKERS[kind]}</span>
          <h2 className="section-title" id={headingId}>
            <Icon name={ROW_ICONS[kind]} size={18} />
            {title}
          </h2>
        </div>
        <div className="section-head-right">
          {kind === "latest" && (
            <Link href="/library" className="section-more-link">
              전체 보기 <Icon name="chevronRight" size={14} />
            </Link>
          )}
          {(edges.previous || edges.next) && <div className="collection-rail-controls" aria-label={`${title} 목록 이동`}>
            <button type="button" className="icon-btn" disabled={!edges.previous} onClick={() => scroll(-1)} aria-label={`${title} 이전 영상들`} title="이전 영상들">
              <Icon name="chevronLeft" size={17} />
            </button>
            <button type="button" className="icon-btn" disabled={!edges.next} onClick={() => scroll(1)} aria-label={`${title} 다음 영상들`} title="다음 영상들">
              <Icon name="chevronRight" size={17} />
            </button>
          </div>}
        </div>
      </div>
      <ul
        ref={railRef}
        className={`media-row-list${dragging ? " is-dragging" : ""}`}
        data-fade-left={edges.previous ? "true" : undefined}
        data-fade-right={edges.next ? "true" : undefined}
        {...handlers}
      >
        {items.map(media => (
          <li key={media.id}>
            <MediaCard
              media={availability[media.id] ? { ...media, ...availability[media.id] } : media}
              variant={compact ? "home" : kind === "related" ? "library" : "feed"}
              isNew={isNew?.(media) ?? false}
              showAdded={kind === "latest"}
              listQuery={listQuery}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
