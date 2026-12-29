"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import PersonThumbnail from "@/components/PersonThumbnail";
import styles from "./ArtistOnboardingCard.module.css";

export interface OnboardingArtist {
  id: string;
  name: string;
  count?: number;
  photo?: string | null;
  thumbnail?: string | null;
}

const RECOMMENDED_COUNT = 3;

export default function ArtistOnboardingCard({
  mode,
  artists: initialArtists,
  initialFollowedIds,
  onComplete,
  onSkip,
  onClose,
}: {
  mode: "inline" | "dialog";
  artists?: OnboardingArtist[];
  initialFollowedIds?: string[];
  onComplete?: () => void;
  onSkip?: () => void;
  onClose?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const bodyId = `${baseId}-body`;
  const [fetchedArtists, setFetchedArtists] = useState<OnboardingArtist[]>([]);
  const [loadingList, setLoadingList] = useState(initialArtists === undefined);
  const [savedFollowed, setSavedFollowed] = useState<Set<string>>(() => new Set(initialFollowedIds ?? []));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialFollowedIds ?? []));
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const artists = initialArtists ?? fetchedArtists;

  useEffect(() => {
    if (mode === "dialog") {
      const el = dialogRef.current;
      if (el && !el.open) el.showModal();
    }
  }, [mode]);

  useEffect(() => {
    if (initialArtists !== undefined && initialFollowedIds !== undefined) return;
    const controller = new AbortController();
    fetch("/api/discover/artist-onboarding", { cache: "no-store", signal: controller.signal })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error("load"))))
      .then((data: { artists?: OnboardingArtist[]; followedIds?: string[] }) => {
        if (controller.signal.aborted) return;
        if (initialArtists === undefined && Array.isArray(data.artists)) {
          setFetchedArtists(data.artists);
        }
        if (initialFollowedIds === undefined && Array.isArray(data.followedIds)) {
          const next = new Set(data.followedIds);
          setSavedFollowed(next);
          setSelected(next);
        }
        setLoadingList(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadingList(false);
          setErrorMessage("가수 목록을 불러오지 못했습니다.");
        }
      });
    return () => controller.abort();
  }, [initialArtists, initialFollowedIds]);

  const filteredArtists = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return artists;
    return artists.filter(artist => artist.name.toLowerCase().includes(term));
  }, [artists, query]);

  const toggleArtist = useCallback((id: string) => {
    setErrorMessage(null);
    setStatusMessage(null);
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const persistSelection = useCallback(async (onlyFailedIds?: string[]) => {
    if (saving || skipping) return;
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);

    const targetIds = onlyFailedIds ?? [
      ...new Set([...savedFollowed, ...selected]),
    ].filter(id => selected.has(id) !== savedFollowed.has(id));

    const nextSaved = new Set(savedFollowed);
    const failed: string[] = [];
    let succeededCount = 0;

    for (const personId of targetIds) {
      const wantFollow = selected.has(personId);
      try {
        const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/follow`, {
          method: wantFollow ? "PUT" : "DELETE",
        });
        if (!res.ok) throw new Error("follow");
        const body = await res.json().catch(() => null) as { following?: boolean } | null;
        if (body?.following === true) nextSaved.add(personId);
        else if (body?.following === false) nextSaved.delete(personId);
        else if (wantFollow) nextSaved.add(personId);
        else nextSaved.delete(personId);
        succeededCount += 1;
      } catch {
        failed.push(personId);
      }
    }

    setSavedFollowed(nextSaved);
    setFailedIds(failed);

    if (failed.length > 0) {
      setSaving(false);
      setErrorMessage(
        succeededCount > 0
          ? `${succeededCount}명은 저장했고 ${failed.length}명은 저장하지 못했습니다. 실패한 항목만 다시 시도해 주세요.`
          : `${failed.length}명의 선택을 저장하지 못했습니다. 다시 시도해 주세요.`,
      );
      return;
    }

    try {
      await fetch("/api/discover/artist-onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete" }),
      });
    } catch { /* 팔로우 저장이 성공했으므로 계속 진행한다. */ }

    setSaving(false);
    setStatusMessage("관심 가수를 저장했습니다.");
    onComplete?.();
    if (mode === "dialog") {
      dialogRef.current?.close();
    }
  }, [mode, onComplete, savedFollowed, saving, selected, skipping]);

  const handleSkip = useCallback(async () => {
    if (saving || skipping) return;
    setSkipping(true);
    setErrorMessage(null);
    try {
      await fetch("/api/discover/artist-onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "skip" }),
      });
    } catch { /* ignore */ }
    setSkipping(false);
    onSkip?.();
  }, [onSkip, saving, skipping]);

  if (mode === "inline" && !loadingList && artists.length === 0) {
    return null;
  }

  const selectedCount = selected.size;
  const isReturningPicker = mode === "dialog" || savedFollowed.size > 0;
  const canStart = selectedCount > 0 || (isReturningPicker && savedFollowed.size > 0);
  const failedNames = failedIds
    .map(id => artists.find(artist => artist.id === id)?.name)
    .filter((name): name is string => Boolean(name));

  const content = (
    <div className={styles.inner}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <span className={styles.kicker}>FIRST PICK</span>
          <h2 id={titleId} className={styles.title}>
            <Icon name="heart" size={18} />
            좋아하는 가수를 골라보세요
          </h2>
          <p className={styles.subtitle}>
            관심 가수를 고르면 홈 추천과 새 무대 소식에 바로 반영됩니다. 3명 정도를 추천하며 1명만 선택해도 시작할 수 있습니다.
          </p>
        </div>
        <div className={styles.headerActions}>
          {mode === "inline" ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              onClick={() => setCollapsed(prev => !prev)}
            >
              {collapsed ? "펼치기" : "접기"}
              <Icon name={collapsed ? "chevronDown" : "chevronUp"} size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn"
              aria-label="닫기" title="닫기"
              onClick={() => dialogRef.current?.close()}
            >
              <Icon name="x" size={18} />
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div id={bodyId} className={styles.body}>
          <div className={styles.toolbar}>
            <div className={`input-group ${styles.searchWrap}`}>
              <Icon name="search" size={16} className="input-icon" />
              <input
                type="search"
                className="input-field"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="가수 이름 검색"
                aria-label="관심 가수 검색"
              />
            </div>
            <div className={styles.counter} aria-live="polite">
              선택 <strong>{selectedCount}</strong>명 · 권장 {RECOMMENDED_COUNT}명
            </div>
          </div>

          {loadingList ? (
            <p role="status" className={styles.emptyNote}>가수 목록을 불러오는 중입니다…</p>
          ) : artists.length === 0 ? (
            <p className={styles.emptyNote}>선택할 수 있는 가수가 아직 없습니다.</p>
          ) : filteredArtists.length === 0 ? (
            <p role="status" className={styles.emptyNote}>일치하는 가수가 없습니다.</p>
          ) : (
            <ul className={styles.grid} role="list" aria-label="선택 가능한 가수 목록">
              {filteredArtists.map(artist => {
                const pressed = selected.has(artist.id);
                const isFailed = failedIds.includes(artist.id);
                return (
                  <li key={artist.id}>
                    <button
                      type="button"
                      className={`${styles.artistCard}${pressed ? ` ${styles.isSelected}` : ""}${isFailed ? ` ${styles.isFailed}` : ""}`}
                      aria-pressed={pressed}
                      onClick={() => toggleArtist(artist.id)}
                    >
                      <PersonThumbnail
                        person={{ name: artist.name, photo: artist.photo, thumbnail: artist.thumbnail }}
                        className={`avatar ${styles.avatar}`}
                      />
                      <span className={styles.artistText}>
                        <strong className={styles.artistName}>{artist.name}</strong>
                        {typeof artist.count === "number" && (
                          <small className={styles.artistCount}>영상 {artist.count.toLocaleString()}개</small>
                        )}
                      </span>
                      <span className={styles.checkMark} aria-hidden="true">
                        <Icon name={pressed ? "check" : "plus"} size={14} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {errorMessage && (
            <div className={styles.errorBox} role="alert">
              <p>{errorMessage}</p>
              {failedNames.length > 0 && <small>대상: {failedNames.join(", ")}</small>}
            </div>
          )}
          {statusMessage && <p className={styles.statusBox} role="status">{statusMessage}</p>}

          <div className={styles.footer}>
            {mode === "inline" ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={saving || skipping}
                onClick={() => void handleSkip()}
              >
                {skipping ? "저장 중…" : "나중에 선택"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={saving}
                onClick={() => dialogRef.current?.close()}
              >
                닫기
              </button>
            )}
            <div className={styles.primaryGroup}>
              {failedIds.length > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saving}
                  onClick={() => void persistSelection(failedIds)}
                >
                  실패한 항목만 다시 시도
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || skipping || loadingList || (!canStart && artists.length > 0)}
                title={!canStart && artists.length > 0 ? "가수를 1명 이상 선택해 주세요." : undefined}
                onClick={() => void persistSelection()}
              >
                <Icon name="sparkles" size={16} />
                {saving
                  ? "저장 중…"
                  : isReturningPicker
                    ? "관심 가수 저장"
                    : selectedCount > 0
                      ? `내 취향으로 시작하기 (${selectedCount}명)`
                      : "가수를 1명 이상 선택하세요"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (mode === "dialog") {
    return (
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby={titleId}
        onClose={() => onClose?.()}
        onClick={event => {
          if (event.target === dialogRef.current) dialogRef.current?.close();
        }}
      >
        {content}
      </dialog>
    );
  }

  return (
    <section className={`card ${styles.card}`} aria-labelledby={titleId}>
      {content}
    </section>
  );
}
