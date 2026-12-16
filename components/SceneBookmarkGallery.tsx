"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import styles from "@/components/WatchShelf.module.css";
import type { PreviewInfo } from "@/lib/media-preview";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { scenePlaybackHref } from "@/lib/scene-bookmark-data";
import { migrateSceneBookmarks, setSceneBookmark } from "@/lib/use-scene-bookmarks";

export interface SceneBookmarkCard {
  mediaId: string;
  timeSec: number;
  title: string;
  person: string | null;
  preview: PreviewInfo | null;
  images: string[];
}

function SceneImage({ item }: { item: SceneBookmarkCard }) {
  const [failed, setFailed] = useState(0);
  const image = item.images[failed];
  if (item.preview) {
    const { src, interval, columns, rows } = item.preview;
    const tile = Math.min(Math.floor(item.timeSec / interval), columns * rows - 1);
    return <span className={styles.sceneSprite}
      style={{
        backgroundImage: `url(${JSON.stringify(src)})`,
        backgroundSize: `${100 * columns}% ${100 * rows}%`,
        backgroundPosition: `${100 * (tile % columns) / Math.max(1, columns - 1)}% ${100 * Math.floor(tile / columns) / Math.max(1, rows - 1)}%`,
      }} />;
  }
  return image ? <Image src={image} alt="" fill unoptimized onError={() => setFailed(failed + 1)} />
    : <span className="thumb-placeholder"><Icon name="film" size={22} strokeWidth={1.5} /></span>;
}

export default function SceneBookmarkGallery({ accountId, items, returnTo }: {
  accountId: string;
  items: SceneBookmarkCard[];
  returnTo: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [removing, setRemoving] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void migrateSceneBookmarks(accountId, undefined, controller.signal)
      .then(changed => { if (changed && !controller.signal.aborted) router.refresh(); })
      .catch(() => { if (!controller.signal.aborted) toast("이 브라우저의 기존 장면을 가져오지 못했습니다.", "error"); });
    return () => controller.abort();
  }, [accountId, router, toast]);

  if (!items.length) return <p className={styles.empty}>저장한 장면이 없습니다.</p>;

  const remove = async (item: SceneBookmarkCard, key: string) => {
    if (removing) return;
    setRemoving(key);
    try {
      await setSceneBookmark(accountId, item.mediaId, item.timeSec, false);
      router.refresh();
    } catch {
      toast("장면을 삭제하지 못했습니다.", "error");
    } finally {
      setRemoving("");
    }
  };

  return <ul className={styles.grid}>
    {items.map(item => {
      const key = `${item.mediaId}:${item.timeSec}`;
      const timestamp = formatDuration(item.timeSec);
      const title = displayTitle(item.title);
      return <li className="continue-card" key={key}>
        <Link className="continue-link" href={scenePlaybackHref(item.mediaId, item.timeSec, returnTo)}>
          <span className="continue-thumb">
            <SceneImage item={item} />
            <span className="continue-resume"><Icon name="play" size={12} />{timestamp}</span>
          </span>
          <span className="continue-text">
            <span className="continue-title" title={title}>{title}</span>
            {item.person && <span className="continue-meta">{item.person}</span>}
          </span>
        </Link>
        <button type="button" className={`icon-btn icon-btn-sm continue-remove ${styles.sceneRemove}`}
          title="장면 삭제" aria-label={`${title} ${timestamp} 장면 삭제`} disabled={Boolean(removing)}
          onClick={() => void remove(item, key)}>
          <Icon name="x" size={16} />
        </button>
      </li>;
    })}
  </ul>;
}
