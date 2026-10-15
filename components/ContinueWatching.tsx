"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { useDragScroll } from "@/lib/use-drag-scroll";

export interface ContinueItem {
  id: string;
  title: string;
  thumbnailPath?: string | null;
  durationSec?: number | null;
  position: number;
  progress?: number;
}

/** 홈 상단 "이어서 보기" — 보다 만 영상을 최근 순으로 보여준다 */
export default function ContinueWatching({ items }: { items: ContinueItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const { dragging, handlers } = useDragScroll();
  const visible = items.filter(i => !hidden.has(i.id));
  if (visible.length === 0) return null;

  const remove = async (id: string) => {
    setHidden(prev => new Set(prev).add(id));
    const res = await fetch(`/api/progress/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setHidden(prev => { const next = new Set(prev); next.delete(id); return next; });
      toast("이어보기 목록에서 지우지 못했습니다.", "error");
      return;
    }
    router.refresh();
  };

  return (
    <section className="continue-section" aria-labelledby="continue-title">
      <h2 className="section-title" id="continue-title">
        <Icon name="clock" size={18} />
        이어서 보기
      </h2>
      <ul className={`continue-list${dragging ? " is-dragging" : ""}`} {...handlers}>
        {visible.map(item => {
          const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
          const remaining = item.durationSec ? formatDuration(item.durationSec - item.position) : "";
          return (
            <li key={item.id} className="continue-card">
              <Link href={`/play/${item.id}`} className="continue-link">
                <span className="continue-thumb">
                  {thumb ? <Image src={thumb} alt="" fill unoptimized /> : (
                    <span className="thumb-placeholder"><Icon name="film" size={22} strokeWidth={1.5} /></span>
                  )}
                  <span className="continue-play"><Icon name="play" size={16} /></span>
                  <span className="media-card-progress" aria-hidden="true">
                    <span style={{ width: `${Math.round((item.progress ?? 0) * 100)}%` }} />
                  </span>
                </span>
                <span className="continue-text">
                  <span className="continue-title" title={item.title}>{displayTitle(item.title)}</span>
                  <span className="continue-meta">
                    {formatDuration(item.position)}부터{remaining && ` · ${remaining} 남음`}
                  </span>
                </span>
              </Link>
              <button
                type="button"
                className="icon-btn icon-btn-sm continue-remove"
                onClick={() => remove(item.id)}
                aria-label={`${item.title} 이어보기 목록에서 지우기`}
                title="목록에서 지우기"
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
