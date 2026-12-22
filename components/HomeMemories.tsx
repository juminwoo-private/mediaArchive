"use client";

import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import Link from "next/link";
import Icon from "@/components/Icon";
import type { HomeMemory } from "@/lib/home-memory";
import { displayTitle } from "@/lib/format-media";
import { useNearViewport } from "@/lib/use-near-viewport";
import styles from "./HomeArchive.module.css";

export default function HomeMemories({ items }: { items: HomeMemory[] }) {
  const { observe: memoriesRef, ready: coversReady } = useNearViewport<HTMLElement>(items.length > 0);
  if (!items.length) return null;
  return (
    <section ref={memoriesRef} aria-labelledby="archive-memories-title" id="archive-memories" className={styles.memories}>
      <div className="collection-section-head">
        <h2 className="section-title" id="archive-memories-title"><Icon name="calendar" size={18} />그날의 아카이브</h2>
      </div>
      <ul className={styles.memoryList}>
        {items.map(item => (
          <li className={styles.memory} key={item.id}>
            <Link href={`/play/${item.id}`} className={styles.memoryLink}>
              <span className={styles.memoryCover}>
                {item.cover && coversReady ? <ResponsiveThumbnail src={item.cover} alt="" sizes="220px" /> : <Icon name="film" size={26} />}
                <span>{item.yearsAgo}년 전 오늘 {item.kind === "watched" ? "시청" : "촬영"}</span>
              </span>
              <strong>{displayTitle(item.title)}</strong>
              <span>{[item.person, item.date].filter(Boolean).join(" · ")}</span>
            </Link>
            <Link className="section-more-link" href={item.chartMonth ? `/discover/charts?view=month&date=${item.chartMonth}` : "/discover/charts"}>
              {item.chartMonth ? "그달 인기곡" : "인기곡 연대기"} <Icon name="chevronRight" size={13} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
