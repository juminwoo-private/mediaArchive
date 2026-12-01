"use client";

import { useState, type ReactNode } from "react";
import Icon from "@/components/Icon";
import ActivityCalendar, { type CalendarMediaItem } from "@/components/ActivityCalendar";
import CollectionGrid, { type CollectionGridItem } from "@/components/CollectionGrid";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./PersonMediaShowcase.module.css";

type ShowcaseTab = "all" | "calendar" | "grid";

export default function PersonMediaShowcase({
  personName,
  items,
  listQuery,
  children,
}: {
  personName: string;
  items: (CalendarMediaItem & CollectionGridItem)[];
  listQuery: string;
  children: ReactNode;
}) {
  const [tab, setTab] = useState<ShowcaseTab>("all");

  return (
    <div className={styles.wrap}>
      <div className={styles.tabs} role="tablist" aria-label="영상 보기 방식">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "all"}
          className={styles.tab}
          onClick={() => {
            playTactileSound("pop");
            setTab("all");
          }}
        >
          <Icon name="layoutGrid" size={15} />
          전체 영상
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "calendar"}
          className={styles.tab}
          onClick={() => {
            playTactileSound("pop");
            setTab("calendar");
          }}
        >
          <Icon name="calendar" size={15} />
          활동기 포토 캘린더
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "grid"}
          className={styles.tab}
          onClick={() => {
            playTactileSound("pop");
            setTab("grid");
          }}
        >
          <Icon name="photoCards" size={15} />
          3×3 포카 도감
        </button>
      </div>

      {tab === "all" && children}
      {tab === "calendar" && <ActivityCalendar items={items} listQuery={listQuery} />}
      {tab === "grid" && <CollectionGrid personName={personName} items={items} listQuery={listQuery} />}
    </div>
  );
}
