"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { getThumbnailSrc } from "@/lib/media-url";
import { featuredMusic } from "@/lib/featured-caption";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { useDragScroll } from "@/lib/use-drag-scroll";
import WatchLaterButton from "@/components/WatchLaterButton";
import styles from "./WatchShelf.module.css";

export interface WatchShelfItem {
  id: string;
  title: string;
  memo?: string | null;
  person?: { name: string } | null;
  thumbnailPath?: string | null;
  durationSec?: number | null;
  position?: number;
  progress?: number;
  updatedAt?: string;
  watchDate?: string;
  watchLater?: boolean;
}

export type WatchShelfTab = "continue" | "recent" | "later";

const EMPTY_LABELS: Record<WatchShelfTab, string> = {
  continue: "이어볼 영상이 없습니다.",
  recent: "이 기간에 본 영상이 없습니다.",
  later: "나중에 볼 영상이 없습니다.",
};

export default function ContinueWatching({ items, mode = "continue", grid = false, returnTo }: {
  items: WatchShelfItem[];
  mode?: WatchShelfTab;
  grid?: boolean;
  returnTo?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [removals, setRemovals] = useState(() => new Map<string, { pending: boolean; updatedAt?: string }>());
  const { dragging, handlers } = useDragScroll();
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [edges, setEdges] = useState({ previous: false, next: false });
  const visible = items.filter(item => {
    const removal = removals.get(item.id);
    return mode !== "continue" || !removal || removal.pending || removal.updatedAt !== item.updatedAt;
  });
  const visibleCount = visible.length;

  useEffect(() => {
    const list = listRef.current;
    if (!list || grid) return;
    const update = () => {
      const previous = list.scrollLeft > 2;
      const next = list.scrollLeft + list.clientWidth < list.scrollWidth - 2;
      setEdges(current => current.previous === previous && current.next === next ? current : { previous, next });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(list);
    list.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", update);
    };
  }, [visibleCount, grid]);

  const turnPage = (event: MouseEvent<HTMLButtonElement>) => {
    const direction = event.currentTarget.dataset.direction === "next" ? 1 : -1;
    const list = listRef.current;
    if (!list || !(direction === 1 ? edges.next : edges.previous)) return;
    const viewport = list.getBoundingClientRect();
    const cards = Array.from(list.children, card => card.getBoundingClientRect());
    const first = Math.max(0, cards.findIndex(card => card.left >= viewport.left - 2));
    const step = Math.max(1, cards.slice(first).filter(card => card.right <= viewport.right + 2).length);
    const index = Math.max(0, Math.min(cards.length - 1, first + step * direction));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ left: list.scrollLeft + cards[index].left - viewport.left, behavior: reduceMotion ? "instant" : "smooth" });
  };
  if (visible.length === 0) return <p className={styles.empty}>{EMPTY_LABELS[mode]}</p>;

  const remove = async ({ id, updatedAt }: WatchShelfItem) => {
    // Removing and reinserting a failed item moves the scroll snap point to the next card.
    if (removals.get(id)?.pending) return;
    setRemovals(prev => new Map(prev).set(id, { pending: true, updatedAt }));
    const endpoint = `/api/progress/${encodeURIComponent(id)}/shelf`;
    const forget = () => setRemovals(prev => {
      const current = new Map(prev);
      current.delete(id);
      return current;
    });
    let token: string;
    try {
      const res = await fetch(endpoint, { method: "PUT" });
      if (!res.ok) throw new Error();
      ({ token } = await res.json());
    } catch {
      forget();
      toast("이어보기 목록에서 지우지 못했습니다.", "error");
      return;
    }
    setRemovals(prev => new Map(prev).set(id, { pending: false, updatedAt }));
    router.refresh();
    toast("이어보기 목록에서 숨겼습니다.", "info", {
      label: "실행 취소",
      run: async () => {
        try {
          const response = await fetch(endpoint, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          });
          if (!response.ok) throw new Error();
          forget();
          router.refresh();
        } catch {
          toast("이어보기 목록을 복원하지 못했습니다.", "error");
        }
      },
    });
  };

  return (
      <div className="continue-shelf">
        {!grid && (edges.previous || edges.next) && ([-1, 1] as const).map(direction => {
          const available = direction === 1 ? edges.next : edges.previous;
          return (
            <button key={direction} type="button" className={`icon-btn continue-turn ${direction === 1 ? "is-next" : "is-previous"}`}
              aria-label={direction === 1 ? "다음 카드" : "이전 카드"} title={direction === 1 ? "다음 카드" : "이전 카드"} aria-controls={listId}
              aria-disabled={!available} tabIndex={available ? 0 : -1}
              data-direction={direction === 1 ? "next" : "previous"} onClick={turnPage}>
              <Icon name={direction === 1 ? "chevronRight" : "chevronLeft"} size={20} />
            </button>
          );
        })}
        <ul
          id={listId}
          ref={listRef}
          className={grid ? styles.grid : `continue-list ${styles.rail}${dragging ? " is-dragging" : ""}`}
          data-fade-left={edges.previous ? "true" : undefined}
          data-fade-right={edges.next ? "true" : undefined}
          {...(!grid && handlers)}
        >
          {visible.map(item => {
            const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
            const position = item.position ?? 0;
            const resumeTime = mode === "continue" ? formatDuration(position) : "";
            const remaining = mode === "continue" && item.durationSec ? formatDuration(Math.max(0, item.durationSec - position)) : "";
            const progress = Math.round(Math.max(0, Math.min(1, item.progress ?? 0)) * 100);
            const { song, stage } = featuredMusic(item.title, item.memo);
            const title = displayTitle(item.title);
            const context = song ? [item.person?.name, stage !== title ? stage : ""].filter(Boolean).join(" · ") : "";
            return (
              <li key={item.id} className="continue-card">
                <Link href={`/play/${item.id}${returnTo ? "?" + new URLSearchParams({ return: returnTo }) : ""}`} className="continue-link">
                  <span className="continue-thumb">
                    {thumb ? <ResponsiveThumbnail src={thumb} alt="" sizes="(max-width: 640px) 50vw, 208px" decoding="async" /> : (
                      <span className="thumb-placeholder"><Icon name="film" size={22} strokeWidth={1.5} /></span>
                    )}
                    {resumeTime && <span className="continue-resume">
                      <Icon name="play" size={12} /> {resumeTime}부터
                    </span>}
                    {mode === "continue" && <span className="media-card-progress" aria-hidden="true">
                      <span style={{ width: `${progress}%` }} />
                    </span>}
                  </span>
                  <span className="continue-text">
                    <span className="continue-heading" title={title}>
                      <span className={context ? "continue-title has-context" : "continue-title"}>{song || title}</span>
                      {context && <span className="continue-context" title={context}>{context}</span>}
                    </span>
                    {remaining && <span className="continue-meta">
                      <Icon name="clock" size={13} /> {remaining} 남음
                    </span>}
                    {mode === "recent" && item.watchDate && <time className="continue-meta" dateTime={item.watchDate}>{item.watchDate}</time>}
                  </span>
                </Link>
                {mode === "continue" ? <button
                  type="button"
                  className="icon-btn icon-btn-sm continue-remove"
                  disabled={Boolean(removals.get(item.id)?.pending)}
                  onClick={() => remove(item)}
                  aria-label={`${item.title} 이어보기 목록에서 지우기`}
                  title="목록에서 지우기"
                >
                  <Icon name="x" size={16} />
                </button> : item.watchLater !== undefined && <WatchLaterButton mediaId={item.id} initialSaved={item.watchLater} card />}
              </li>
            );
          })}
        </ul>
      </div>
  );
}
