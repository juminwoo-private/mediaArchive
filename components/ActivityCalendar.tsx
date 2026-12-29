"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./ActivityCalendar.module.css";

export interface CalendarMediaItem {
  id: string;
  title: string;
  recordedAt: string | null;
  thumbnailPath: string | null;
  durationSec?: number | null;
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function parseRecordedYmd(raw: string | null): { ym: string; ymd: string } | null {
  if (!raw) return null;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const ym = `${iso[1]}-${iso[2]}`;
      return { ym, ymd: `${ym}-${iso[3]}` };
    }
    return null;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 1990 || year > 2100) return null;
  const ym = `${year}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return { ym, ymd: `${ym}-${String(d.getUTCDate()).padStart(2, "0")}` };
}

export default function ActivityCalendar({ items, listQuery }: { items: CalendarMediaItem[]; listQuery: string }) {
  const { months, byDay } = useMemo(() => {
    const monthSet = new Set<string>();
    const map = new Map<string, CalendarMediaItem[]>();
    for (const item of items) {
      const parsed = parseRecordedYmd(item.recordedAt);
      if (!parsed) continue;
      monthSet.add(parsed.ym);
      const list = map.get(parsed.ymd) ?? [];
      list.push(item);
      map.set(parsed.ymd, list);
    }
    return {
      months: [...monthSet].sort((a, b) => b.localeCompare(a)),
      byDay: map,
    };
  }, [items]);

  const [monthIdx, setMonthIdx] = useState(0);
  const activeMonth = months[Math.min(monthIdx, Math.max(0, months.length - 1))] ?? "";

  const monthDays = useMemo(() => {
    if (!activeMonth) return [];
    const [y, m] = activeMonth.split("-").map(Number);
    const firstDow = new Date(y, m - 1, 1).getDay();
    const totalDays = new Date(y, m, 0).getDate();
    const cells: ({ day: number; ymd: string; items: CalendarMediaItem[] } | null)[] = Array(firstDow).fill(null);
    for (let d = 1; d <= totalDays; d++) {
      const ymd = `${activeMonth}-${String(d).padStart(2, "0")}`;
      cells.push({ day: d, ymd, items: byDay.get(ymd) ?? [] });
    }
    return cells;
  }, [activeMonth, byDay]);

  const defaultDay = useMemo(() => {
    const firstWithMedia = monthDays.find(cell => cell && cell.items.length > 0);
    return firstWithMedia?.ymd ?? "";
  }, [monthDays]);

  const [selectedYmd, setSelectedYmd] = useState<string>("");
  const currentYmd = selectedYmd.startsWith(activeMonth) && byDay.has(selectedYmd) ? selectedYmd : defaultDay;
  const dayItems = currentYmd ? (byDay.get(currentYmd) ?? []) : [];

  if (!months.length) {
    return (
      <div className="empty-state">
        <span className="empty-state-icon"><Icon name="calendar" size={28} /></span>
        <p className="empty-state-title">촬영일이 등록된 영상이 아직 없습니다</p>
        <p className="empty-state-desc">영상에 촬영일을 입력하면 활동기 포토 캘린더에 우표처럼 모여요.</p>
      </div>
    );
  }

  return (
    <section className={styles.wrap} aria-label="활동기 포토 캘린더">
      <div className={styles.topbar}>
        <div>
          <span className={styles.kicker}>ACTIVITY SCRAPBOOK</span>
          <h3 className={styles.heading}>활동기 포토 캘린더</h3>
        </div>
        <div className={styles.nav}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={monthIdx >= months.length - 1}
            onClick={() => {
              playTactileSound("flip");
              setMonthIdx(i => Math.min(months.length - 1, i + 1));
            }}
            aria-label="이전 활동 월" title="이전 활동 월"
          >
            <Icon name="chevronLeft" size={16} />
          </button>
          <select
            className="input-field"
            aria-label="활동 월 선택"
            value={activeMonth}
            onChange={e => {
              const idx = months.indexOf(e.target.value);
              if (idx >= 0) setMonthIdx(idx);
            }}
          >
            {months.map(m => <option key={m} value={m}>{m.replace("-", ".")}</option>)}
          </select>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={monthIdx <= 0}
            onClick={() => {
              playTactileSound("flip");
              setMonthIdx(i => Math.max(0, i - 1));
            }}
            aria-label="다음 활동 월" title="다음 활동 월"
          >
            <Icon name="chevronRight" size={16} />
          </button>
        </div>
      </div>

      <div className={styles.layout}>
        <div className={styles.calBox}>
          <div className={styles.weekdays}>
            {WEEKDAYS.map(w => <span key={w}>{w}</span>)}
          </div>
          <div className={styles.days}>
            {monthDays.map((cell, idx) => {
              if (!cell) return <span key={`empty-${idx}`} className={styles.blank} aria-hidden="true" />;
              const hasMedia = cell.items.length > 0;
              const cover = hasMedia ? getThumbnailSrc(cell.items[0].id, cell.items[0].thumbnailPath) : null;
              const selected = currentYmd === cell.ymd;
              return (
                <button
                  key={cell.ymd}
                  type="button"
                  disabled={!hasMedia}
                  className={styles.dayBtn}
                  data-has-media={hasMedia || undefined}
                  aria-label={`${cell.ymd}, 영상 ${cell.items.length}편`}
                  aria-pressed={selected}
                  onClick={() => {
                    playTactileSound("pop");
                    setSelectedYmd(cell.ymd);
                  }}
                >
                  {cover && <Image src={cover} alt="" fill unoptimized sizes="72px" className={styles.dayThumb} />}
                  <span className={styles.dayNum}>{cell.day}</span>
                  {cell.items.length > 1 && <span className={styles.dayCount}>{cell.items.length}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <aside className={styles.detail} aria-label="선택한 날짜의 영상">
          {currentYmd && <div className={styles.detailDate}>{currentYmd.replaceAll("-", ".")} · {dayItems.length}편</div>}
          <div className={styles.detailList}>
            {dayItems.map(item => {
              const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
              const duration = formatDuration(item.durationSec);
              return (
                <Link key={item.id} href={`/play/${item.id}${listQuery}`} className={styles.entry}>
                  <span className={styles.entryThumb}>
                    {thumb ? <Image src={thumb} alt="" fill unoptimized sizes="96px" /> : <Icon name="film" size={18} />}
                  </span>
                  <span className={styles.entryCopy}>
                    <strong>{displayTitle(item.title)}</strong>
                    {duration && <span>{duration}</span>}
                  </span>
                  <Icon name="play" size={15} className={styles.entryPlay} />
                </Link>
              );
            })}
          </div>
        </aside>
      </div>
    </section>
  );
}
