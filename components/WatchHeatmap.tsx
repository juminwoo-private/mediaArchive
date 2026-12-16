"use client";

import Link from "next/link";
import { useState } from "react";
import styles from "./StatsRecap.module.css";

export default function WatchHeatmap({ dailyCounts }: { dailyCounts: Record<string, number> }) {
  const days = Object.entries(dailyCounts);
  const [active, setActive] = useState<string | null>(null);
  const current = days.find(([date]) => date === active);
  return (
    <section className={`card ${styles.heatmap}`} aria-labelledby="watch-heatmap-title">
      <div className={styles.heading}>
        <h2 className="section-title" id="watch-heatmap-title">취향이 자란 5주</h2>
        <span className={styles.eyebrow}>35 DAYS</span>
      </div>
      <p className={styles.description}>날짜를 선택하면 해당 영상 목록을 볼 수 있어요.</p>
      <div className={styles.cells} aria-label="최근 35일 날짜별 시청 편수">
        {days.map(([date, count]) => (
          <button type="button" key={date} className={styles.cell}
            data-level={count === 0 ? 0 : count === 1 ? 1 : count < 4 ? 2 : 3}
            aria-label={`${date}, ${count}편 시청`} aria-pressed={active === date}
            onFocus={() => setActive(date)} onClick={() => setActive(date)}>
            <span>{Number(date.slice(-2))}</span>
          </button>
        ))}
      </div>
      <div className={styles.heatmapFooter}>
        <span>{days[0]?.[0].slice(5).replace("-", "/")} — {days.at(-1)?.[0].slice(5).replace("-", "/")}</span>
        <span className={styles.legend}>편수 {['0', '1', '2–3', '4+'].map((label, i) => <span key={label}><i data-level={i} />{label}</span>)}</span>
      </div>
      <p className={styles.tooltip} aria-live="polite">{current && <>{current[0]} · {current[1]}편 시청 {current[1] > 0 && <Link href={`/stats?detail=day&date=${current[0]}`}>영상 보기 →</Link>}</>}</p>
    </section>
  );
}
