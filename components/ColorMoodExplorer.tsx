"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { fallbackTextMood, MOOD_COLORS, sampleImageMood, type MoodColorId } from "@/lib/mood-color";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./ColorMoodExplorer.module.css";

export interface MoodExplorerItem {
  id: string;
  title: string;
  thumbnailPath?: string | null;
  durationSec?: number | null;
  person?: { name: string } | null;
  tags?: { tag: { name: string } }[];
}

export default function ColorMoodExplorer({ items }: { items: MoodExplorerItem[] }) {
  const candidates = useMemo(() => items.filter(m => Boolean(m.thumbnailPath)).slice(0, 48), [items]);
  const [selected, setSelected] = useState<MoodColorId | "all">("all");
  const [sampledMoods, setSampledMoods] = useState<Record<string, MoodColorId>>({});
  const pendingMoodsRef = useRef<Record<string, MoodColorId>>({});
  const flushRafRef = useRef(0);

  useEffect(() => () => {
    if (flushRafRef.current) cancelAnimationFrame(flushRafRef.current);
  }, []);

  if (candidates.length < 3) return null;

  const queueMood = (id: string, mood: MoodColorId) => {
    if (sampledMoods[id] || pendingMoodsRef.current[id]) return;
    pendingMoodsRef.current[id] = mood;
    if (!flushRafRef.current) {
      flushRafRef.current = requestAnimationFrame(() => {
        flushRafRef.current = 0;
        const batch = pendingMoodsRef.current;
        if (!Object.keys(batch).length) return;
        pendingMoodsRef.current = {};
        setSampledMoods(prev => ({ ...prev, ...batch }));
      });
    }
  };

  const resolveMood = (item: MoodExplorerItem) =>
    sampledMoods[item.id] ?? fallbackTextMood(item.title, (item.tags ?? []).map(t => t.tag.name));

  const filtered = selected === "all" ? [] : candidates.filter(item => resolveMood(item) === selected).slice(0, 12);

  return (
    <section className={styles.section} aria-labelledby="mood-color-title">
      <div className={styles.bar}>
        <div className={styles.head}>
          <span className={styles.kicker}>COLOR-FIRST DISCOVERY</span>
          <h2 id="mood-color-title" className={styles.title}>오늘 끌리는 색감으로 찾기</h2>
        </div>

        <div className={styles.chips} role="group" aria-label="무드 컬러 선택">
          <button
            type="button"
            className={styles.chip}
            aria-pressed={selected === "all"}
            onClick={() => {
              playTactileSound("pop");
              setSelected("all");
            }}
          >
            접기
          </button>
          {MOOD_COLORS.map(color => (
            <button
              key={color.id}
              type="button"
              className={styles.chip}
              aria-pressed={selected === color.id}
              onClick={() => {
                playTactileSound("pop");
                setSelected(prev => (prev === color.id ? "all" : color.id));
              }}
            >
              <span className={styles.dot} style={{ background: color.swatch }} aria-hidden="true" />
              <span>{color.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 컬러 칩을 열었을 때만 동일 출처 썸네일의 대표 색상을 백그라운드에서 지연 샘플링한다 */}
      {selected !== "all" && (
        <div className={styles.sampler} aria-hidden="true">
          {candidates.slice(0, 24).map(item => {
            const src = getThumbnailSrc(item.id, item.thumbnailPath);
            if (!src || !src.startsWith("/") || sampledMoods[item.id]) return null;
            return (
              // eslint-disable-next-line @next/next/no-img-element -- 24x16 색상 추출용 오프스크린 샘플러
              <img
                key={item.id}
                src={src}
                alt=""
                width={24}
                height={16}
                loading="lazy"
                onLoad={e => {
                  const mood = sampleImageMood(e.currentTarget);
                  if (mood) queueMood(item.id, mood);
                }}
              />
            );
          })}
        </div>
      )}

      {selected !== "all" && (
        filtered.length > 0 ? (
          <div className={styles.grid}>
            {filtered.map(item => {
              const src = getThumbnailSrc(item.id, item.thumbnailPath);
              const duration = formatDuration(item.durationSec);
              return (
                <Link key={item.id} href={`/play/${item.id}`} className={styles.card}>
                  <div className={styles.thumb}>
                    {src && <Image src={src} alt="" fill unoptimized sizes="220px" />}
                    {duration && <span className={styles.duration}>{duration}</span>}
                  </div>
                  <div className={styles.meta}>
                    {item.person?.name && <span className={styles.person}>{item.person.name}</span>}
                    <strong className={styles.cardTitle}>{displayTitle(item.title)}</strong>
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className={styles.empty}>
            <Icon name="sparkles" size={15} />
            이 색감에 어울리는 영상을 더 모으고 있어요. 다른 컬러를 눌러 보세요!
          </p>
        )
      )}
    </section>
  );
}
