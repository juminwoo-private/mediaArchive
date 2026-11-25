"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import styles from "./PlaylistAlbumCover.module.css";

interface PlaylistAlbumCoverProps {
  href: string;
  name: string;
  smart: boolean;
  covers: string[];
  count: number;
}

export default function PlaylistAlbumCover({ href, name, smart, covers, count }: PlaylistAlbumCoverProps) {
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const images = covers.filter(src => !failedImages.includes(src));
  const countLabel = `${count.toLocaleString("ko-KR")}개`;

  return (
    <Link
      href={href}
      className={`${styles.cover} playlist-cover`}
      aria-label={`${name} ${smart ? "스마트" : "일반"} 재생목록 열기, 영상 ${countLabel}`}
    >
      <span className={styles.photos} data-count={images.length} aria-hidden="true">
        {images.length ? images.map(src => (
          <span className={styles.photo} key={src}>
            <Image src={src} alt="" fill unoptimized onError={() => setFailedImages(failed => [...failed, src])} />
          </span>
        )) : (
          <span className={styles.placeholder}>
            <Icon name="listVideo" size={34} strokeWidth={1.5} />
          </span>
        )}
      </span>
      {smart && <span className={styles.tab} aria-hidden="true">스마트</span>}
      <span className={styles.count} aria-hidden="true"><Icon name="listVideo" size={14} />{countLabel}</span>
    </Link>
  );
}
