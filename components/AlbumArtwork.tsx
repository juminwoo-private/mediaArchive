"use client";

import { useState } from "react";
import Image from "next/image";
import Icon from "./Icon";
import styles from "./ArtistAlbums.module.css";

interface Props {
  src?: string;
  detail?: boolean;
  eager?: boolean;
}

export default function AlbumArtwork({ src, detail, eager }: Props) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={detail ? styles.recordCover : styles.cover} aria-hidden="true">
      <Icon name="disc" size={32} />
      {src && !failed && (
        <Image
          src={src}
          alt=""
          width={300}
          height={300}
          sizes={detail ? "(max-width: 480px) 72px, 96px" : "(max-width: 480px) 46vw, 190px"}
          loading={eager ? "eager" : "lazy"}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
