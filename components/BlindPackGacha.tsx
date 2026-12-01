"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { getThumbnailSrc } from "@/lib/media-url";
import { displayTitle, formatDuration, formatStampDate } from "@/lib/format-media";
import { featuredMusic } from "@/lib/featured-caption";
import { highlightStart } from "@/lib/highlight";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./BlindPackGacha.module.css";

export interface GachaItem {
  id: string;
  title: string;
  memo?: string | null;
  thumbnailPath?: string | null;
  durationSec?: number | null;
  recordedAt?: Date | string | null;
  viewCount?: number;
  person?: { id?: string; name: string } | null;
  markers?: { label: string; startSec: number }[];
}

interface DrawnCard {
  item: GachaItem;
  startSec: number;
  sceneLabel: string;
  rarity: "SSR HOLO" | "SR FOIL" | "LIMITED";
}

function pickCard(pool: GachaItem[], excludeId?: string): DrawnCard | null {
  if (!pool.length) return null;
  const candidates = pool.length > 1 && excludeId ? pool.filter(item => item.id !== excludeId) : pool;
  const item = candidates[Math.floor(Math.random() * candidates.length)];
  const validMarkers = (item.markers ?? []).filter(m => m.label.trim() && m.startSec >= 0);
  const marker = validMarkers.length ? validMarkers[Math.floor(Math.random() * validMarkers.length)] : null;
  const startSec = marker ? Math.floor(marker.startSec) : highlightStart(item.durationSec);
  const sceneLabel = marker?.label.trim() || "하이라이트 구간";
  const rarity: DrawnCard["rarity"] = marker
    ? "SSR HOLO"
    : (item.viewCount ?? 0) >= 5
      ? "SR FOIL"
      : "LIMITED";
  return { item, startSec, sceneLabel, rarity };
}

/** 홈 벤토 우측의 비로그인 체험형 '오늘의 포카 팩 뜯기' 카드 */
export default function BlindPackGacha({ items }: { items: GachaItem[] }) {
  const pool = useMemo(() => items.filter(item => Boolean(item.thumbnailPath)), [items]);
  const [drawn, setDrawn] = useState<DrawnCard | null>(null);
  const [drawCount, setDrawCount] = useState(0);

  if (!pool.length) return null;

  const openPack = () => {
    const next = pickCard(pool, drawn?.item.id);
    if (!next) return;
    playTactileSound("chime");
    setDrawn(next);
    setDrawCount(count => count + 1);
  };

  const thumb = drawn ? getThumbnailSrc(drawn.item.id, drawn.item.thumbnailPath) : null;
  const songTitle = drawn
    ? featuredMusic(drawn.item.title, drawn.item.memo).song || displayTitle(drawn.item.title)
    : "";
  const stampDate = drawn ? formatStampDate(drawn.item.recordedAt) : "";

  return (
    <section className={styles.packCard} aria-labelledby="blind-pack-title">
      <div className={styles.head}>
        <div>
          <span className={styles.kicker}>DAILY BLIND PACK</span>
          <h2 className={styles.title} id="blind-pack-title">오늘의 포카 팩 뜯기</h2>
        </div>
        {drawn && (
          <button type="button" className={styles.retryBtn} onClick={openPack} aria-label="다른 포토카드 다시 뽑기">
            <Icon name="refresh" size={14} />
            다시 뽑기
          </button>
        )}
      </div>

      {!drawn ? (
        <button type="button" className={styles.sealed} onClick={openPack}>
          <span className={styles.sealedCopy}>
            <span className={styles.serial}>SEALED EDITION // {String(pool.length).padStart(2, "0")} CARDS</span>
            <strong>오늘의 레전드 장면 1장 뽑기</strong>
            <span>누르면 은박 팩이 열리고 추천 장면이 나와요</span>
          </span>
          <span className={styles.cta}>
            <Icon name="sparkles" size={15} />
            팩 뜯기
          </span>
        </button>
      ) : (
        <div key={`${drawn.item.id}-${drawCount}`} className={styles.revealed}>
          <Link href={`/play/${drawn.item.id}?t=${drawn.startSec}`} className={styles.thumb} aria-label={`${songTitle} ${formatDuration(drawn.startSec)}부터 재생`}>
            {thumb && <Image src={thumb} alt="" fill unoptimized sizes="88px" />}
            <span className={styles.timeBadge}>{formatDuration(drawn.startSec)}</span>
          </Link>
          <div className={styles.meta}>
            <div className={styles.badges}>
              <span className={styles.rarity}>{drawn.rarity}</span>
              {drawn.item.person?.name && <span className={styles.artist}>{drawn.item.person.name}</span>}
              {stampDate && <span className={styles.date}>{stampDate}</span>}
            </div>
            <Link href={`/play/${drawn.item.id}?t=${drawn.startSec}`} className={styles.cardTitle}>
              {songTitle}
            </Link>
            <div className={styles.actions}>
              <Link href={`/play/${drawn.item.id}?t=${drawn.startSec}`} className={styles.playLink}>
                <Icon name="play" size={13} />
                {drawn.sceneLabel} 보기
              </Link>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
