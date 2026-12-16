"use client";

import { useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { artToneRef } from "@/components/ArtTone";
import Icon from "@/components/Icon";
import styles from "./PlaylistAlbumCover.module.css";

interface PlaylistAlbumCoverProps {
  playlistId: string;
  href: string;
  name: string;
  smart: boolean;
  covers: string[];
  count: number;
}

const PRESETS = [
  ["standard", "기본"], ["vinyl", "LP"], ["cassette", "카세트"], ["cd", "CD 케이스"],
] as const;
type CoverPreset = (typeof PRESETS)[number][0];
const COVER_CHANGED = "media-playlist-cover-change";
const subscribe = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener(COVER_CHANGED, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(COVER_CHANGED, listener);
  };
};
const serverPreset = () => "standard" as const;

export function PlaylistCoverPhotos({ covers, compact = false }: { covers: string[]; compact?: boolean }) {
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const images = covers.filter(src => !failedImages.includes(src));
  return <span className={compact ? `${styles.photos} ${styles.compact}` : styles.photos}
    data-count={images.length} aria-hidden="true">
    {images.length ? images.map(src => (
      <span className={styles.photo} key={src}>
        <Image src={src} alt="" fill unoptimized onError={() => setFailedImages(failed => [...failed, src])} />
      </span>
    )) : (
      <span className={styles.placeholder}><Icon name="listVideo" size={compact ? 18 : 34} strokeWidth={1.5} /></span>
    )}
  </span>;
}

export default function PlaylistAlbumCover({ playlistId, href, name, smart, covers, count }: PlaylistAlbumCoverProps) {
  const [temporaryPreset, setTemporaryPreset] = useState<CoverPreset | null>(null);
  const key = `media-playlist-cover:${smart ? "smart" : "manual"}:${playlistId}`;
  const preset = useSyncExternalStore(subscribe, () => {
    try {
      const saved = localStorage.getItem(key);
      return PRESETS.find(([id]) => id === saved)?.[0] ?? "standard";
    } catch { return "standard"; }
  }, serverPreset);
  const activePreset = temporaryPreset ?? preset;
  const countLabel = `${count.toLocaleString("ko-KR")}개`;

  return (
    <>
      <Link
        ref={artToneRef}
        href={href}
        className={`${styles.cover} playlist-cover`}
        data-preset={activePreset}
        aria-label={`${name} ${smart ? "스마트" : "일반"} 재생목록 열기, 영상 ${countLabel}`}
      >
        {(activePreset === "vinyl" || activePreset === "cd") && <span className={styles.disc} aria-hidden="true" />}
        <PlaylistCoverPhotos covers={covers} />
        {activePreset === "cassette" && <span className={styles.reels} aria-hidden="true" />}
        {smart && <span className={styles.tab} aria-hidden="true">스마트</span>}
        <span className={styles.count} aria-hidden="true"><Icon name="listVideo" size={14} />{countLabel}</span>
      </Link>
      <label className={styles.coverOptions}>
        <span>커버 스타일</span>
        <select className="input-field" value={activePreset} aria-label={`${name} 커버 스타일`} onChange={event => {
          const value = event.target.value as CoverPreset;
          try {
            localStorage.setItem(key, value);
            setTemporaryPreset(null);
            window.dispatchEvent(new Event(COVER_CHANGED));
          } catch { setTemporaryPreset(value); }
        }}>
          {PRESETS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </>
  );
}
