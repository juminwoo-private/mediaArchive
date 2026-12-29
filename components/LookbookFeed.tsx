"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { artToneRef } from "@/components/ArtTone";
import Icon from "@/components/Icon";
import { OUTFIT_STATUS, type OutfitBounds, type OutfitProduct } from "@/lib/outfits-shared";
import { responsiveSrcSet, responsiveThumbnailUrl } from "@/lib/thumbnail-width";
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
  const photoRef = useRef<HTMLDivElement>(null);
  const detail = photo.hotspots.find(item => item.id === (hovered ?? selected));
  const person = photo.media.person?.name;
  const date = formatMediaDate(photo.media.recordedAt);
  const timestamp = formatDuration(photo.timeSec);
  const image = `/api/media/${photo.media.id}/outfits/${photo.id}`;
  const playHref = `/play/${photo.media.id}?t=${photo.timeSec}`;

  useEffect(() => {
    if (selected === null && hovered === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!photoRef.current?.contains(event.target as Node)) {
        setSelected(null);
        setHovered(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelected(null);
        setHovered(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [selected, hovered]);

  return (
    <article ref={artToneRef} className={styles.card} data-art-tone="lookbook">
      <div
        ref={photoRef}
        className={styles.photo}
        onPointerLeave={() => setHovered(null)}
        onClick={event => {
          if (event.target === event.currentTarget || (event.target as HTMLElement).tagName === "IMG") {
            setSelected(null);
            setHovered(null);
          }
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && detail) {
            setSelected(null);
            setHovered(null);
            event.stopPropagation();
          }
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 로그인 쿠키가 필요한 주소라 직접 줄인 srcset을 쓴다 */}
        <img src={responsiveThumbnailUrl(image, 960) ?? image} srcSet={responsiveSrcSet(image)} alt={person ? `${person}의 착장` : "영상에서 저장한 착장"} width={960} height={540} loading="lazy" sizes="(max-width: 560px) 80vw, (max-width: 950px) 50vw, 33vw" />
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
            <div className={styles.popoverActions}>
              <Link href={playHref} aria-label={`${timestamp}부터 영상 보기`}><Icon name="play" size={16} />영상 보기</Link>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label="착장 정보 닫기" title="착장 정보 닫기"
                onClick={() => { setSelected(null); setHovered(null); }}
              >
                <Icon name="x" size={15} />
              </button>
            </div>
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
