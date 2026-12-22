"use client";

import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { getThumbnailSrc } from "@/lib/media-url";
import type { MindmapMediaItem } from "@/lib/mindmap-layout";
import { useDragScroll } from "@/lib/use-drag-scroll";
import { useNearViewport } from "@/lib/use-near-viewport";

const RadialMindmap = dynamic(() => import("@/components/RadialMindmap"), {
  loading: () => <p role="status" className="collection-section-note">마인드맵을 불러오는 중…</p>,
});

export interface PersonStory {
  id: string;
  name: string;
  count: number;
  /** 프로필 사진 주소. 없으면 그 인물의 가장 최근 썸네일을 쓴다 */
  photo: string | null;
  /** 프로필에 보여줄 영상(그 인물의 가장 최근 썸네일) */
  coverId: string;
  coverPath: string | null;
  /** 지난 방문 이후 새 영상이 있으면 링을 강조 */
  hasNew: boolean;
}

interface PersonStoriesProps {
  stories: PersonStory[];
  selected: string;
  onSelect: (name: string) => void;
  media?: MindmapMediaItem[];
  listQuery?: string;
  deferPhotos?: boolean;
  onOpenArtistPicker?: () => void;
}

/** 홈 인물 목록(3:4 멤버 카드 또는 한 화면 방사형 마인드맵). */
export default function PersonStories({ stories, selected, onSelect, media, listQuery = "", deferPhotos = false, onOpenArtistPicker }: PersonStoriesProps) {
  const { dragging, handlers } = useDragScroll();
  const railRef = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const [displayMode, setDisplayMode] = useState<"rail" | "mindmap">("rail");
  const { observe: storySectionRef, ready: storyPhotosReady } = useNearViewport<HTMLElement>(deferPhotos && stories.length > 0 && displayMode === "rail");

  useEffect(() => {
    if (displayMode !== "rail") return;
    const rail = railRef.current;
    if (!rail) return;
    const update = () => {
      const previous = rail.scrollLeft > 2;
      const next = rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 2;
      setEdges(current => current.previous === previous && current.next === next ? current : { previous, next });
    };
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    rail.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      rail.removeEventListener("scroll", update);
    };
  }, [stories, displayMode]);

  useEffect(() => {
    if (displayMode !== "rail") return;
    const rail = railRef.current;
    const card = rail?.querySelector('[aria-pressed="true"]');
    if (!rail || !card) return;
    const viewport = rail.getBoundingClientRect();
    const choice = card.getBoundingClientRect();
    if (choice.left < viewport.left || choice.right > viewport.right) {
      rail.scrollLeft += (choice.left + choice.right - viewport.left - viewport.right) / 2;
    }
  }, [selected, displayMode]);

  if (stories.length === 0) return null;

  const selectedStoryId = stories.find(s => s.name === selected)?.id ?? null;

  return (
    <section ref={storySectionRef} className="story-section" aria-label="인물별 보기">
      <div className="collection-section-head">
        <div className="section-head-stack">
          <span className="section-kicker">ARTISTS</span>
          <h2 className="section-title"><Icon name="user" size={18} />인물별 보기</h2>
        </div>
        <div className="story-head-right">
          {onOpenArtistPicker && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenArtistPicker}>
              <Icon name="heart" size={14} />
              관심 가수 선택
            </button>
          )}
          {media && media.length > 0 && (
            <div className="story-mode-switch" role="group" aria-label="인물별 보기 방식">
              <button
                type="button"
                className="story-mode-btn"
                aria-pressed={displayMode === "rail"}
                onClick={() => setDisplayMode("rail")}
              >
                <Icon name="layoutList" size={14} />
                가로
              </button>
              <button
                type="button"
                className="story-mode-btn"
                aria-pressed={displayMode === "mindmap"}
                onClick={() => setDisplayMode("mindmap")}
              >
                <Icon name="mindmap" size={14} />
                마인드맵
              </button>
            </div>
          )}
          <span className="collection-section-note">{stories.length.toLocaleString()}명의 인물</span>
        </div>
      </div>

      {displayMode === "mindmap" && media ? (
        <RadialMindmap
          items={media}
          artists={stories}
          initialFocusId={selectedStoryId}
          listQuery={listQuery}
          compact
          allowGroupSwitch
          onFilterPerson={onSelect}
        />
      ) : (
        <ul
          ref={railRef}
          className={`story-list${dragging ? " is-dragging" : ""}`}
          data-fade-left={edges.previous ? "true" : undefined}
          data-fade-right={edges.next ? "true" : undefined}
          {...handlers}
        >
          {stories.map(story => {
            const thumb = story.photo ?? getThumbnailSrc(story.coverId, story.coverPath);
            return (
              <li key={story.id}>
                <button
                  type="button"
                  className={`story${story.hasNew ? " has-new" : ""}`}
                  aria-pressed={selected === story.name}
                  onClick={() => onSelect(selected === story.name ? "" : story.name)}
                  title={`${story.name} · 영상 ${story.count}개`}
                >
                  <span className="story-photo">
                    {thumb && storyPhotosReady ? <ResponsiveThumbnail src={thumb} alt="" sizes="160px" /> : <span className="story-initial">{story.name.charAt(0)}</span>}
                    {story.hasNew && <span className="story-new">NEW<span className="sr-only"> 새 영상 있음</span></span>}
                    {selected === story.name && <span className="story-selected"><Icon name="check" size={14} /></span>}
                    <span className="story-overlay">
                      <span className="story-name">{story.name}</span>
                      <span className="story-count">영상 {story.count}개</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
