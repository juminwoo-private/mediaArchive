"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { getThumbnailSrc } from "@/lib/media-url";
import { featuredMusic } from "@/lib/featured-caption";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { useDragScroll } from "@/lib/use-drag-scroll";

export interface ContinueItem {
  id: string;
  title: string;
  memo?: string | null;
  person?: { name: string } | null;
  thumbnailPath?: string | null;
  durationSec?: number | null;
  position: number;
  progress?: number;
}

/** 홈 상단 "이어서 보기" — 보다 만 영상을 최근 순으로 보여준다 */
export default function ContinueWatching({ items }: { items: ContinueItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [removals, setRemovals] = useState(() => new Map<string, "pending" | "removed">());
  const { dragging, handlers } = useDragScroll();
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [edges, setEdges] = useState({ previous: false, next: false });
  const visible = items.filter(item => removals.get(item.id) !== "removed");
  const visibleCount = visible.length;

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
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
  }, [visibleCount]);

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
  if (visible.length === 0) return null;

  const remove = async (id: string) => {
    // Removing and reinserting a failed item moves the scroll snap point to the next card.
    if (removals.has(id)) return;
    setRemovals(prev => new Map(prev).set(id, "pending"));
    const res = await fetch(`/api/progress/${id}`, { method: "DELETE" }).catch(() => null);
    setRemovals(prev => {
      const next = new Map(prev);
      if (res?.ok) next.set(id, "removed");
      else next.delete(id);
      return next;
    });
    if (!res?.ok) {
      toast("이어보기 목록에서 지우지 못했습니다.", "error");
      return;
    }
    router.refresh();
  };

  return (
    <section className="continue-section" aria-labelledby="continue-title">
      <div className="collection-section-head">
        <div className="section-head-stack">
          <span className="section-kicker">CONTINUE WATCHING</span>
          <h2 className="section-title" id="continue-title">
            <Icon name="clock" size={18} />
            이어서 보기
          </h2>
        </div>
      </div>
      <div className="continue-shelf">
        {(edges.previous || edges.next) && ([-1, 1] as const).map(direction => {
          const available = direction === 1 ? edges.next : edges.previous;
          return (
            <button key={direction} type="button" className={`icon-btn continue-turn ${direction === 1 ? "is-next" : "is-previous"}`}
              aria-label={direction === 1 ? "이어서 보기 다음 카드" : "이어서 보기 이전 카드"} aria-controls={listId}
              aria-disabled={!available} tabIndex={available ? 0 : -1}
              data-direction={direction === 1 ? "next" : "previous"} onClick={turnPage}>
              <Icon name={direction === 1 ? "chevronRight" : "chevronLeft"} size={20} />
            </button>
          );
        })}
        <ul
          id={listId}
          ref={listRef}
          className={`continue-list${dragging ? " is-dragging" : ""}`}
          data-fade-left={edges.previous ? "true" : undefined}
          data-fade-right={edges.next ? "true" : undefined}
          {...handlers}
        >
          {visible.map(item => {
            const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
            const resumeTime = formatDuration(item.position);
            const remaining = item.durationSec ? formatDuration(Math.max(0, item.durationSec - item.position)) : "";
            const progress = Math.round(Math.max(0, Math.min(1, item.progress ?? 0)) * 100);
            const { song, stage } = featuredMusic(item.title, item.memo);
            const title = displayTitle(item.title);
            const context = song ? [item.person?.name, stage !== title ? stage : ""].filter(Boolean).join(" · ") : "";
            return (
              <li key={item.id} className="continue-card">
                <Link href={`/play/${item.id}`} className="continue-link">
                  <span className="continue-thumb">
                    {thumb ? <Image src={thumb} alt="" fill unoptimized /> : (
                      <span className="thumb-placeholder"><Icon name="film" size={22} strokeWidth={1.5} /></span>
                    )}
                    {resumeTime && <span className="continue-resume">
                      <Icon name="play" size={12} /> {resumeTime}부터
                    </span>}
                    <span className="media-card-progress" aria-hidden="true">
                      <span style={{ width: `${progress}%` }} />
                    </span>
                  </span>
                  <span className="continue-text">
                    <span className="continue-heading" title={title}>
                      <span className={context ? "continue-title has-context" : "continue-title"}>{song || title}</span>
                      {context && <span className="continue-context" title={context}>{context}</span>}
                    </span>
                    {remaining && <span className="continue-meta">
                      <Icon name="clock" size={13} /> {remaining} 남음
                    </span>}
                  </span>
                </Link>
                <button
                  type="button"
                  className="icon-btn icon-btn-sm continue-remove"
                  disabled={removals.get(item.id) === "pending"}
                  onClick={() => remove(item.id)}
                  aria-label={`${item.title} 이어보기 목록에서 지우기`}
                  title="목록에서 지우기"
                >
                  <Icon name="x" size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
