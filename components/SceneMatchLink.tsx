"use client";

import Link from "next/link";
import Icon from "@/components/Icon";
import { formatDuration } from "@/lib/format-media";
import type { SceneMarker } from "@/lib/media-filter";

interface SceneMatchLinkProps {
  mediaId: string;
  /** 재생 화면에 넘길 목록 조건(쿼리스트링, "" 가능) */
  listQuery: string;
  marker: SceneMarker;
}

/** 검색어와 맞은 구간·챕터: 누르면 그 장면부터 재생 (?t=초) */
export default function SceneMatchLink({ mediaId, listQuery, marker }: SceneMatchLinkProps) {
  const href = `/play/${mediaId}${listQuery}${listQuery ? "&" : "?"}t=${Math.floor(marker.startSec)}`;
  return (
    <Link href={href} className="scene-match" title={`${marker.label} 장면부터 재생`}>
      <Icon name="play" size={11} />
      <span className="scene-match-time">{formatDuration(marker.startSec)}</span>
      <span className="scene-match-label">{marker.label}</span>
    </Link>
  );
}
