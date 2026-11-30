"use client";

import { useId, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { OUTFIT_STATUS, type OutfitBounds, type OutfitProduct } from "@/lib/outfits-shared";
import { displayTitle, formatDuration, formatMediaDate } from "@/lib/format-media";
import styles from "./LookbookFeed.module.css";

interface LookbookPhoto {
  id: string;
  timeSec: number;
  description: string;
  media: { id: string; title: string; recordedAt: Date | null; person: { name: string } | null };
  hotspots: { id: string; category: string; name: string; brand: string; status: OutfitProduct["status"]; bounds: OutfitBounds }[];
}

function LookbookCard({ photo }: { photo: LookbookPhoto }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const panelId = useId();
  const detail = photo.hotspots.find(item => item.id === (hovered ?? selected));
  const person = photo.media.person?.name;
  const date = formatMediaDate(photo.media.recordedAt);
  const timestamp = formatDuration(photo.timeSec);
  const playHref = `/play/${photo.media.id}?t=${photo.timeSec}`;

  return (
    <article className={styles.card}>
      <div className={styles.photo} onPointerLeave={() => setHovered(null)} onKeyDown={event => {
        if (event.key === "Escape" && detail) {
          setSelected(null);
          setHovered(null);
          event.stopPropagation();
        }
      }}>
        <Image src={`/api/media/${photo.media.id}/outfits/${photo.id}`} alt={person ? `${person}의 착장` : "영상에서 저장한 착장"} width={960} height={540} unoptimized sizes="(max-width: 560px) 100vw, (max-width: 950px) 50vw, 33vw" />
        {photo.hotspots.map(({ id, bounds, name, category }, index) => (
          <button key={id} type="button" className={styles.dot} aria-label={`${index + 1}번 ${name || category}`}
            aria-expanded={detail?.id === id} aria-controls={detail?.id === id ? panelId : undefined}
            style={{ left: `${(bounds.x + bounds.width / 2) * 100}%`, top: `${(bounds.y + bounds.height / 2) * 100}%` }}
            onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(id); }}
            onClick={() => {
              setHovered(null);
              setSelected(current => current === id ? null : id);
            }}
          ><span>{index + 1}</span></button>
        ))}
        {detail && (
          <div className={styles.popover} id={panelId} data-top={detail.bounds.y + detail.bounds.height / 2 > .6 || undefined}>
            <div>
              <span>{detail.category} · {OUTFIT_STATUS[detail.status]}</span>
              <strong>{[detail.brand, detail.name].filter(Boolean).join(" · ") || detail.category}</strong>
            </div>
            <Link href={playHref} aria-label={`${timestamp}부터 영상 보기`}><Icon name="play" size={16} />영상 보기</Link>
          </div>
        )}
      </div>
      <div className={styles.caption}>
        {(person || date) && <p>{[person, date].filter(Boolean).join(" · ")}</p>}
        <h2>{displayTitle(photo.media.title)}</h2>
        {photo.description.trim() && <p className={styles.description}>{photo.description}</p>}
        <Link className={styles.playLink} href={playHref}><Icon name="play" size={15} />{timestamp}부터 보기</Link>
      </div>
    </article>
  );
}

export default function LookbookFeed({ photos }: { photos: LookbookPhoto[] }) {
  return <div className={styles.feed}>{photos.map(photo => <LookbookCard key={photo.id} photo={photo} />)}</div>;
}
