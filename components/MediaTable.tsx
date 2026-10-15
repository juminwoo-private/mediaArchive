"use client";

import Link from "next/link";
import Image from "next/image";
import Icon from "@/components/Icon";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration, formatResolution } from "@/lib/format-media";
import { formatFileSize } from "@/lib/format-file-size";
import { WATCH_STATES, type SceneMarker, type SortValue, type WatchState } from "@/lib/media-filter";
import SceneMatchLink from "@/components/SceneMatchLink";

export interface TableMedia {
  id: string;
  title: string;
  thumbnailPath?: string | null;
  createdAt: string | Date;
  viewCount: number;
  durationSec?: number | null;
  fileSize?: number | null;
  height?: number | null;
  watchState?: WatchState;
  person?: { id: string; name: string } | null;
  markers?: SceneMarker[];
}

// 머리글을 눌러 정렬할 수 있는 칸 (정렬 값은 SORT_OPTIONS의 "칸_방향")
type SortableField = "durationSec" | "height" | "fileSize" | "viewCount" | "createdAt";

interface MediaTableProps {
  items: TableMedia[];
  listQuery: string;
  sortBy: SortValue;
  onSort: (value: SortValue) => void;
  isNew: (media: TableMedia) => boolean;
  selectMode: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  /** 검색어와 맞은 구간·챕터 (제목 아래 "그 장면부터 재생") */
  matchedMarker: (media: TableMedia) => SceneMarker | undefined;
}

/** 홈 "표" 보기: 길이·해상도·용량을 한눈에 보고 머리글로 정렬 (정리할 영상 고르기용) */
export default function MediaTable({ items, listQuery, sortBy, onSort, isNew, selectMode, selectedIds, onToggleSelect, matchedMarker }: MediaTableProps) {
  const [sortField, sortOrder] = sortBy.split("_");
  const showWatch = items.some(m => m.watchState);

  // 같은 칸을 다시 누르면 방향을 바꾸고, 다른 칸은 큰(최근) 값부터
  const sortHeader = (field: SortableField, label: string) => {
    const active = sortField === field;
    const next = (active && sortOrder === "desc" ? `${field}_asc` : `${field}_desc`) as SortValue;
    return (
      <th aria-sort={active ? (sortOrder === "asc" ? "ascending" : "descending") : undefined}>
        <button type="button" className={`table-sort${active ? " is-active" : ""}`} onClick={() => onSort(next)}>
          {label}
          {active && <Icon name={sortOrder === "asc" ? "arrowUp" : "arrowDown"} size={13} />}
        </button>
      </th>
    );
  };

  return (
    <div className="table-wrap media-table-wrap">
      <table className="media-table">
        <thead>
          <tr>
            {selectMode && <th className="media-table-check"><span className="sr-only">선택</span></th>}
            <th>제목</th>
            <th>인물</th>
            {sortHeader("durationSec", "길이")}
            {sortHeader("height", "해상도")}
            {sortHeader("fileSize", "용량")}
            {sortHeader("viewCount", "조회")}
            {sortHeader("createdAt", "추가일")}
            {showWatch && <th>시청</th>}
          </tr>
        </thead>
        <tbody>
          {items.map(media => {
            const thumb = getThumbnailSrc(media.id, media.thumbnailPath);
            const selected = selectedIds.has(media.id);
            const scene = matchedMarker(media);
            const watchLabel = media.watchState && media.watchState !== "unwatched"
              ? WATCH_STATES.find(s => s.value === media.watchState)?.label
              : "";
            return (
              <tr
                key={media.id}
                className={selected ? "is-selected" : undefined}
                onClick={selectMode ? () => onToggleSelect(media.id) : undefined}
              >
                {selectMode && (
                  <td className="media-table-check">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => onToggleSelect(media.id)}
                      onClick={e => e.stopPropagation()}
                      aria-label={`${media.title} 선택`}
                    />
                  </td>
                )}
                <td>
                  <Link
                    href={`/play/${media.id}${listQuery}`}
                    className="media-table-title"
                    title={media.title}
                    onClick={selectMode ? e => e.preventDefault() : undefined}
                  >
                    <span className="media-table-thumb">
                      {thumb ? <Image src={thumb} alt="" fill unoptimized /> : <Icon name="film" size={16} />}
                    </span>
                    <span className="media-table-name">{displayTitle(media.title)}</span>
                    {isNew(media) && <span className="new-badge">NEW</span>}
                  </Link>
                  {!selectMode && scene && <SceneMatchLink mediaId={media.id} listQuery={listQuery} marker={scene} />}
                </td>
                <td>{media.person?.name ?? "—"}</td>
                <td className="num">{formatDuration(media.durationSec) || "—"}</td>
                <td>{formatResolution(media.height) || "—"}</td>
                <td className="num">{media.fileSize ? formatFileSize(media.fileSize) : "—"}</td>
                <td className="num">{media.viewCount.toLocaleString()}</td>
                <td>{new Date(media.createdAt).toLocaleDateString("ko-KR")}</td>
                {showWatch && <td>{watchLabel}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
