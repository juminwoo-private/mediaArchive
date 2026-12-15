"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import type { MediaAlbumInfo } from "@/lib/media-album";
import styles from "./MediaAlbumCard.module.css";

interface MediaAlbumCardProps {
  mediaId: string;
  personId?: string;
}

export default function MediaAlbumCard({ mediaId, personId }: MediaAlbumCardProps) {
  const [album, setAlbum] = useState<MediaAlbumInfo | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/media/${encodeURIComponent(mediaId)}/album`, { cache: "no-store", signal: controller.signal })
      .then(res => (res.ok ? res.json().catch(() => null) : null))
      .then((data: { album?: MediaAlbumInfo | null } | null) => {
        if (!controller.signal.aborted && data?.album) {
          setAlbum(data.album);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [mediaId]);

  if (!album) return null;

  const metaParts: string[] = [album.artistName];
  if (album.releaseDate) metaParts.push(album.releaseDate.replace(/-/g, "."));
  if (album.trackNumber) {
    metaParts.push(album.trackCount ? `${album.trackNumber}/${album.trackCount}번 트랙` : `${album.trackNumber}번 트랙`);
  }

  return (
    <section className={styles.card} aria-label="수록 앨범 정보">
      {album.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- 외부 Apple Music 커버 이미지
        <img className={styles.cover} src={album.coverUrl} alt={`${album.albumName} 앨범 커버`} referrerPolicy="no-referrer" />
      )}
      <div className={styles.body}>
        <span className={styles.eyebrow}>
          <Icon name="disc" size={13} />
          수록 앨범 · {album.trackName}
        </span>
        <h3 className={styles.album}>{album.albumName}</h3>
        <p className={styles.meta}>{metaParts.join(" · ")}</p>
        {(album.appleMusicUrl || personId) && (
          <div className={styles.actions}>
            {album.appleMusicUrl && (
              <a href={album.appleMusicUrl} target="_blank" rel="noopener noreferrer">
                Apple Music에서 보기
                <Icon name="externalLink" size={12} />
              </a>
            )}
            {personId && (
              <Link href={`/persons/${encodeURIComponent(personId)}?albums=1#artist-albums`}>
                인물 음반 목록
              </Link>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
