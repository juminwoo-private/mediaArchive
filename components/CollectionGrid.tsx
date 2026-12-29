"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { displayTitle } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./CollectionGrid.module.css";

export interface CollectionGridItem {
  id: string;
  title: string;
  thumbnailPath: string | null;
  isFavorite?: boolean;
  watchState?: string;
}

const STORAGE_KEY = "media-collected-ids";
const COLLECT_EVENT = "media-collected-change";
const BOARD_SIZE = 9;

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(COLLECT_EVENT, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(COLLECT_EVENT, listener);
  };
}

function readLocalIdsRaw(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function markCollectedLocally(id: string) {
  try {
    const parsed = JSON.parse(readLocalIdsRaw());
    const set = new Set<string>(Array.isArray(parsed) ? parsed.filter(v => typeof v === "string") : []);
    set.add(id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set].slice(-500)));
    window.dispatchEvent(new Event(COLLECT_EVENT));
  } catch {}
}

export default function CollectionGrid({
  personName,
  items,
  listQuery,
}: {
  personName: string;
  items: CollectionGridItem[];
  listQuery: string;
}) {
  const localRaw = useSyncExternalStore(subscribe, readLocalIdsRaw, () => "[]");
  const localSet = useMemo(() => {
    try {
      const parsed = JSON.parse(localRaw);
      return new Set<string>(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set<string>();
    }
  }, [localRaw]);

  const totalBoards = Math.max(1, Math.ceil(items.length / BOARD_SIZE));
  const [boardIndex, setBoardIndex] = useState(0);
  const safeBoard = Math.min(boardIndex, totalBoards - 1);
  const boardItems = items.slice(safeBoard * BOARD_SIZE, (safeBoard + 1) * BOARD_SIZE);

  const collectedCount = boardItems.filter(
    item => item.watchState === "watched" || item.isFavorite || localSet.has(item.id),
  ).length;
  const pct = boardItems.length ? Math.round((collectedCount / boardItems.length) * 100) : 0;
  const completed = boardItems.length > 0 && collectedCount === boardItems.length;

  return (
    <section className={styles.wrap} aria-label={`${personName} 3x3 포카 도감`}>
      <div className={styles.head}>
        <div>
          <span className={styles.kicker}>COLLECTION GRID · PAGE {safeBoard + 1}/{totalBoards}</span>
          <h3 className={styles.title}>{personName} 3×3 포카 도감</h3>
          <p className={styles.desc}>영상을 끝까지 보거나 즐겨찾기에 담으면 슬롯이 해금됩니다.</p>
        </div>

        {totalBoards > 1 && (
          <div className={styles.pager}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={safeBoard <= 0}
              onClick={() => {
                playTactileSound("flip");
                setBoardIndex(i => Math.max(0, i - 1));
              }}
              aria-label="이전 도감 판" title="이전 도감 판"
            >
              <Icon name="chevronLeft" size={16} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={safeBoard >= totalBoards - 1}
              onClick={() => {
                playTactileSound("flip");
                setBoardIndex(i => Math.min(totalBoards - 1, i + 1));
              }}
              aria-label="다음 도감 판" title="다음 도감 판"
            >
              <Icon name="chevronRight" size={16} />
            </button>
          </div>
        )}
      </div>

      <div className={styles.progressWrap}>
        <div className={styles.progressText}>
          <span>수집률 {collectedCount} / {boardItems.length} ({pct}%)</span>
          {completed && <span className={styles.completeBadge}>★ GRID COMPLETE!</span>}
        </div>
        <div className={styles.track} aria-hidden="true">
          <div className={styles.fill} style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className={styles.grid}>
        {boardItems.map((item, idx) => {
          const collected = item.watchState === "watched" || item.isFavorite || localSet.has(item.id);
          const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
          const slotNo = safeBoard * BOARD_SIZE + idx + 1;
          return (
            <Link
              key={item.id}
              href={`/play/${item.id}${listQuery}`}
              className={styles.slot}
              data-collected={collected || undefined}
              onClick={() => {
                playTactileSound(collected ? "pop" : "chime");
                if (!collected) markCollectedLocally(item.id);
              }}
            >
              {thumb && (
                <Image
                  src={thumb}
                  alt=""
                  fill
                  unoptimized
                  sizes="220px"
                  className={collected ? styles.imgCollected : styles.imgLocked}
                />
              )}
              {collected && <span className={styles.holo} aria-hidden="true" />}
              <span className={styles.slotTop}>
                <span className={styles.slotNo}>#{String(slotNo).padStart(2, "0")}</span>
                <span className={styles.slotState}>
                  <Icon name={collected ? "check" : "lock"} size={13} />
                </span>
              </span>
              <span className={styles.slotBottom}>
                <strong>{displayTitle(item.title)}</strong>
                <span>{collected ? "수집 완료" : "보고 획득하기"}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
