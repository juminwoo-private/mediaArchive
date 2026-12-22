"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import Icon from "@/components/Icon";
import { getThumbnailSrc } from "@/lib/media-url";

interface PlaylistPanelProps {
  id: string;
  name: string;
  currentId: string;
  items: { id: string; title: string; thumbnailPath: string | null }[];
}

/** 재생목록에서 재생 중일 때 목록 전체 (현재 영상 강조, 목록 안에서만 현재 위치로 스크롤) */
export default function PlaylistPanel({ id, name, currentId, items }: PlaylistPanelProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const position = items.findIndex(m => m.id === currentId) + 1;

  useEffect(() => {
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>("[aria-current]");
    // scrollIntoView는 페이지 전체를 움직이므로 목록 상자만 스크롤한다 (목록이 position: relative라 offsetTop은 목록 기준)
    if (list && current) list.scrollTop = current.offsetTop - list.clientHeight / 2 + current.clientHeight / 2;
  }, [currentId]);

  return (
    <section className="card playlist-panel" aria-labelledby="playlist-panel-title">
      <div className="playlist-panel-head">
        <h2 className="playlist-panel-title" id="playlist-panel-title">
          <Icon name="listVideo" size={17} />
          {name}
        </h2>
        <span className="playlist-panel-count">{position} / {items.length}</span>
        <Link href={`/playlists/${id}`} className="btn btn-ghost btn-sm">재생목록 보기</Link>
      </div>
      <ol className="playlist-panel-list" ref={listRef}>
        {items.map((media, index) => {
          const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
          const isCurrent = media.id === currentId;
          return (
            <li key={media.id}>
              <Link
                href={`/play/${media.id}?list=${id}`}
                className={`playlist-panel-item${isCurrent ? " is-current" : ""}`}
                aria-current={isCurrent ? "true" : undefined}
                title={media.title}
              >
                <span className="playlist-panel-index">{isCurrent ? <Icon name="play" size={11} /> : index + 1}</span>
                <span className="playlist-panel-thumb">
                  {thumb ? <ResponsiveThumbnail src={thumb} alt="" sizes="96px" /> : <Icon name="film" size={16} />}
                </span>
                <span className="playlist-panel-name">{media.title}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
