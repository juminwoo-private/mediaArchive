"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ContinueWatching, { type WatchShelfItem, type WatchShelfTab } from "@/components/ContinueWatching";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import styles from "./WatchShelf.module.css";

const TABS = [
  ["continue", "이어보기"],
  ["recent", "최근 본"],
  ["later", "나중에 볼"],
] as const;

export function WatchLaterPreference({ initialEnabled }: { initialEnabled: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [pending, setPending] = useState(false);

  const change = async (next: boolean) => {
    setPending(true);
    setEnabled(next);
    try {
      const response = await fetch("/api/watch-later/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ removeOnCompletion: next }),
      });
      if (!response.ok) throw new Error();
      router.refresh();
    } catch {
      setEnabled(!next);
      toast("나중에 볼 설정을 저장하지 못했습니다.", "error");
    } finally {
      setPending(false);
    }
  };

  return <label className={styles.preference}>
    <input type="checkbox" checked={enabled} disabled={pending} onChange={event => void change(event.target.checked)} />
    다 보면 목록에서 빼기
  </label>;
}

export default function WatchShelf({ items, autoRemove }: { items: Record<WatchShelfTab, WatchShelfItem[]>; autoRemove: boolean }) {
  const firstNonEmpty = TABS.find(([tab]) => items[tab].length)?.[0] ?? "continue";
  const [selected, setSelected] = useState<WatchShelfTab>(firstNonEmpty);
  const [visited, setVisited] = useState(() => new Set([firstNonEmpty]));
  const selectTab = (tab: WatchShelfTab) => {
    setSelected(tab);
    setVisited(previous => previous.has(tab) ? previous : new Set([...previous, tab]));
  };
  return (
    <section className={`continue-section ${styles.shelf}`} id="continue-watching" aria-labelledby="watch-shelf-heading">
      <header className={styles.header}>
        <h2 className="section-title" id="watch-shelf-heading"><Icon name="clock" size={17} />나의 시청</h2>
        <div className={styles.tabs} role="group" aria-label="나의 시청 목록">
          {TABS.map(([tab, label]) => (
            <button type="button" key={tab} aria-pressed={selected === tab} aria-controls="watch-shelf-list" onClick={() => selectTab(tab)}>
              {label}
            </button>
          ))}
        </div>
        <Link className={styles.historyLink} href={selected === "later" ? "/history?tab=later" : "/history"}>
          {selected === "later" ? "전체 목록" : "시청 기록"}
          <Icon name="chevronRight" size={14} />
        </Link>
      </header>
      <div id="watch-shelf-list" aria-label={TABS.find(([tab]) => tab === selected)?.[1]}>
        {TABS.map(([tab]) => (
          <div key={tab} hidden={selected !== tab}>
            {visited.has(tab) && <ContinueWatching mode={tab} items={items[tab]} />}
          </div>
        ))}
        <div hidden={selected !== "later"}><WatchLaterPreference initialEnabled={autoRemove} /></div>
      </div>
    </section>
  );
}
