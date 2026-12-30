"use client";

import { useCallback, useEffect, useMemo, useState, type SetStateAction } from "react";
import Icon from "@/components/Icon";
import MediaCard from "@/components/MediaCard";
import ActivityCalendar, { type CalendarMediaItem } from "@/components/ActivityCalendar";
import CollectionGrid, { type CollectionGridItem } from "@/components/CollectionGrid";
import PersonPhotoGallery from "@/components/PersonPhotoGallery";
import { featuredMusic } from "@/lib/featured-caption";
import type { WatchState } from "@/lib/media-filter";
import type { PersonPhotoItem } from "@/lib/person-photo-shared";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./PersonMediaShowcase.module.css";

type ShowcaseTab = "all" | "calendar" | "grid" | "photos";
type TypeFilter = "all" | "fancam" | "live" | "link";
type SortOrder = "latest" | "popular" | "recorded";

const INITIAL_VISIBLE_SONGS = 8;
const MAX_VISIBLE_TAGS = 12;

export interface PersonShowcaseMedia extends CalendarMediaItem, CollectionGridItem {
  memo?: string | null;
  type: string;
  isExternal: boolean;
  isNas?: boolean;
  createdAt: string;
  viewCount: number;
  width?: number | null;
  height?: number | null;
  userId?: string | null;
  isHidden?: boolean;
  progress?: number;
  watchState?: WatchState;
  person?: { id?: string; name: string; profileImage?: string | null } | null;
  tags?: { tagId: string; tag: { name: string } }[];
  _count?: { comments: number };
}

const FANCAM_RE = /직캠|페이스캠|입덕직캠|fancam|face\s?cam/i;
const LIVE_RE = /라이브|콘서트|무대|앙코르|live|concert|stage/i;

function matchesType(item: PersonShowcaseMedia, type: TypeFilter): boolean {
  if (type === "all") return true;
  if (type === "link") return item.isExternal;
  const tagText = (item.tags ?? []).map(t => t.tag.name).join(" ");
  const text = `${item.title} ${item.memo ?? ""} ${tagText}`;
  if (type === "fancam") return FANCAM_RE.test(text);
  return LIVE_RE.test(text);
}

/** 이 창에서 사진을 바꾼 인물. 뒤로 가기로 돌아오면 Next가 바꾸기 전 화면을 되살리므로 목록을 다시 받는다 */
const changedPersonIds = new Set<string>();

export default function PersonMediaShowcase({
  personId,
  personName,
  items,
  listQuery,
  initialPhotos = [],
  currentUserId = null,
  isAdminUser = false,
  naverConfigured = false,
}: {
  personId?: string;
  personName: string;
  items: PersonShowcaseMedia[];
  listQuery: string;
  initialPhotos?: PersonPhotoItem[];
  currentUserId?: string | null;
  isAdminUser?: boolean;
  naverConfigured?: boolean;
}) {
  const [tab, setTab] = useState<ShowcaseTab>(() => (items.length === 0 && personId ? "photos" : "all"));
  // 사진 탭을 벗어났다 돌아와도 방금 올린 사진이 남도록 목록을 여기서 들고 있는다
  const [photos, setPhotos] = useState(initialPhotos);
  const changePhotos = useCallback((next: SetStateAction<PersonPhotoItem[]>) => {
    if (personId) changedPersonIds.add(personId);
    setPhotos(next);
  }, [personId]);
  useEffect(() => {
    if (!personId || !changedPersonIds.has(personId)) return;
    fetch(`/api/persons/${encodeURIComponent(personId)}/photos`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (data) setPhotos(data.photos); })
      .catch(() => {});
  }, [personId]);
  const [selectedSong, setSelectedSong] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [sortBy, setSortBy] = useState<SortOrder>("latest");
  const [songsExpanded, setSongsExpanded] = useState(false);

  const songByItemId = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      const song = featuredMusic(item.title, item.memo).song?.trim();
      if (song) map.set(item.id, song);
    }
    return map;
  }, [items]);

  const songCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const song of songByItemId.values()) {
      counts.set(song, (counts.get(song) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"));
  }, [songByItemId]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      for (const { tag } of item.tags ?? []) {
        counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
      .slice(0, MAX_VISIBLE_TAGS);
  }, [items]);

  const availableTypes = useMemo(() => {
    const list: { id: TypeFilter; label: string }[] = [];
    if (items.some(item => matchesType(item, "fancam"))) list.push({ id: "fancam", label: "직캠" });
    if (items.some(item => matchesType(item, "live"))) list.push({ id: "live", label: "라이브·무대" });
    if (items.some(item => item.isExternal)) list.push({ id: "link", label: "링크 전용" });
    return list;
  }, [items]);

  const hasActiveFilter = Boolean(selectedSong || selectedTag || typeFilter !== "all");

  const top4 = useMemo(() => {
    if (items.length < 4) return [];
    const sorted = [...items].sort((a, b) => b.viewCount - a.viewCount || b.createdAt.localeCompare(a.createdAt));
    return sorted[0].viewCount > 0 ? sorted.slice(0, 4) : [];
  }, [items]);

  const filteredItems = useMemo(() => {
    const filtered = items.filter(item => {
      if (selectedSong && songByItemId.get(item.id) !== selectedSong) return false;
      if (selectedTag && !(item.tags ?? []).some(t => t.tag.name === selectedTag)) return false;
      if (!matchesType(item, typeFilter)) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === "popular") return b.viewCount - a.viewCount || b.createdAt.localeCompare(a.createdAt);
      if (sortBy === "recorded") {
        const ad = a.recordedAt ?? a.createdAt;
        const bd = b.recordedAt ?? b.createdAt;
        return bd.localeCompare(ad);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [items, songByItemId, selectedSong, selectedTag, typeFilter, sortBy]);

  const visibleSongs = songsExpanded ? songCounts : songCounts.slice(0, INITIAL_VISIBLE_SONGS);

  const resetFilters = () => {
    setSelectedSong("");
    setSelectedTag("");
    setTypeFilter("all");
  };

  return (
    <div className={styles.wrap}>
      {tab === "all" && !hasActiveFilter && top4.length === 4 && (
        <section className={styles.topSection} aria-labelledby="person-top4-title">
          <div className={styles.sectionHead}>
            <div className={styles.sectionTitleRow}>
              <span className={styles.topBadge}>TOP 4</span>
              <h2 className="section-title" id="person-top4-title">가장 많이 본 무대</h2>
            </div>
            <span className={styles.sectionHint}>조회수 기준 상위 4편</span>
          </div>
          <div className={styles.topGrid}>
            {top4.map((item, idx) => (
              <MediaCard
                key={item.id}
                media={item}
                listQuery={listQuery}
                rank={idx + 1}
                cleanTitle
                borderless
                eager
              />
            ))}
          </div>
        </section>
      )}

      {tab !== "photos" && (songCounts.length > 0 || tagCounts.length > 0) && (
        <section className={styles.chipSection} aria-label="곡별 및 태그 필터">
          <div className={styles.chipHead}>
            <span className={styles.chipLabel}>곡별 · 태그 모아보기</span>
            {(selectedSong || selectedTag) && (
              <button type="button" className={styles.clearBtn} onClick={resetFilters}>
                선택 초기화
              </button>
            )}
          </div>

          {songCounts.length > 0 && (
            <div className={styles.chipRow} role="group" aria-label="곡별 필터">
              <button
                type="button"
                className={styles.pill}
                aria-pressed={selectedSong === ""}
                onClick={() => setSelectedSong("")}
              >
                전체 곡
              </button>
              {visibleSongs.map(([song, count]) => (
                <button
                  key={song}
                  type="button"
                  className={styles.pill}
                  aria-pressed={selectedSong === song}
                  onClick={() => setSelectedSong(prev => (prev === song ? "" : song))}
                >
                  <span>{song}</span>
                  <span className={styles.pillCount}>{count}</span>
                </button>
              ))}
              {songCounts.length > INITIAL_VISIBLE_SONGS && (
                <button
                  type="button"
                  className={styles.expandBtn}
                  aria-expanded={songsExpanded}
                  onClick={() => setSongsExpanded(v => !v)}
                >
                  {songsExpanded ? "접기 ▴" : `전체 ${songCounts.length}곡 ▾`}
                </button>
              )}
            </div>
          )}

          {tagCounts.length > 0 && (
            <div className={styles.chipRow} role="group" aria-label="태그 필터">
              {tagCounts.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  className={styles.tagPill}
                  aria-pressed={selectedTag === tag}
                  onClick={() => setSelectedTag(prev => (prev === tag ? "" : tag))}
                >
                  <span>#{tag}</span>
                  <span className={styles.tagCount}>{count}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <div className={styles.toolbar}>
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
          {personId && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "photos"}
              className={styles.tab}
              onClick={() => {
                playTactileSound("pop");
                setTab("photos");
              }}
            >
              <Icon name="image" size={15} />
              사진{photos.length > 0 ? ` (${photos.length})` : ""}
            </button>
          )}
        </div>

        {tab !== "photos" && (
        <div className={styles.controls}>
          {availableTypes.length > 0 && (
            <div className={styles.typeGroup} role="group" aria-label="영상 유형">
              <button
                type="button"
                className={styles.typeBtn}
                aria-pressed={typeFilter === "all"}
                onClick={() => setTypeFilter("all")}
              >
                전체
              </button>
              {availableTypes.map(t => (
                <button
                  key={t.id}
                  type="button"
                  className={styles.typeBtn}
                  aria-pressed={typeFilter === t.id}
                  onClick={() => setTypeFilter(prev => (prev === t.id ? "all" : t.id))}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {tab !== "calendar" && (
            <div className={styles.sortGroup} role="group" aria-label="정렬">
              {([
                ["latest", "최신순"],
                ["popular", "인기순"],
                ["recorded", "촬영일순"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={styles.sortBtn}
                  aria-pressed={sortBy === id}
                  onClick={() => setSortBy(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        )}
      </div>

      {tab === "photos" && personId ? (
        <PersonPhotoGallery
          personId={personId}
          personName={personName}
          photos={photos}
          currentUserId={currentUserId}
          isAdminUser={isAdminUser}
          naverConfigured={naverConfigured}
          onPhotosChange={changePhotos}
        />
      ) : (
        <>
          {hasActiveFilter && (
            <div className={styles.filterSummary} role="status">
              <span>{filteredItems.length.toLocaleString()}개 영상 표시 중</span>
              <button type="button" className={styles.clearBtn} onClick={resetFilters}>
                필터 초기화
              </button>
            </div>
          )}

          {filteredItems.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon"><Icon name={items.length === 0 ? "film" : "search"} size={26} /></div>
              <p className="empty-state-title">{items.length === 0 ? "볼 수 있는 영상이 없습니다" : "조건에 맞는 영상이 없습니다"}</p>
              {hasActiveFilter && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                  필터 초기화
                </button>
              )}
            </div>
          ) : tab === "calendar" ? (
            <ActivityCalendar items={filteredItems} listQuery={listQuery} />
          ) : tab === "grid" ? (
            <CollectionGrid personName={personName} items={filteredItems} listQuery={listQuery} />
          ) : (
            <div className="media-grid">
              {filteredItems.map((m, index) => (
                <MediaCard
                  key={m.id}
                  media={m}
                  listQuery={listQuery}
                  cleanTitle
                  borderless
                  eager={index < 4}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
