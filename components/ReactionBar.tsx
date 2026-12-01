"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";
import { pickDueReactions, REACTION_OPTIONS, type ReactionBucket, type ReactionEmoji } from "@/lib/media-reactions-shared";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./ReactionBar.module.css";

export interface FloatingReaction {
  id: number;
  mediaId: string;
  emoji: string;
  label: string;
  leftPct: number;
}

export function useMediaReactions(mediaId: string, enabled: boolean, currentTime: number, playing = false) {
  const toast = useToast();
  const [store, setStore] = useState<{ mediaId: string; buckets: ReactionBucket[]; total: number }>({
    mediaId,
    buckets: [],
    total: 0,
  });
  const [showOverlay, setShowOverlay] = useState(true);
  const [floating, setFloating] = useState<FloatingReaction[]>([]);
  const [sending, setSending] = useState(false);
  const lastSecRef = useRef<{ mediaId: string; sec: number | null }>({ mediaId, sec: null });
  const currentMediaIdRef = useRef(mediaId);
  useEffect(() => {
    currentMediaIdRef.current = mediaId;
    lastSecRef.current = { mediaId, sec: null };
  }, [mediaId]);
  const floatSeq = useRef(1);
  const timersRef = useRef<Set<number>>(new Set());
  const currentSec = Number.isFinite(currentTime) && currentTime >= 0 ? Math.floor(currentTime) : 0;

  const buckets = useMemo(() => (store.mediaId === mediaId ? store.buckets : []), [store, mediaId]);
  const total = store.mediaId === mediaId ? store.total : 0;
  const visibleFloating = useMemo(
    () => (showOverlay ? floating.filter(item => item.mediaId === mediaId) : []),
    [floating, mediaId, showOverlay],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
    };
  }, [mediaId]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let canceled = false;
    fetch(`/api/media/${encodeURIComponent(mediaId)}/reactions`, { signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (canceled || !data) return;
        setStore({
          mediaId,
          buckets: Array.isArray(data.reactions) ? data.reactions : [],
          total: typeof data.total === "number" ? data.total : 0,
        });
      })
      .catch(() => {});
    return () => {
      canceled = true;
      controller.abort();
    };
  }, [mediaId, enabled]);

  const spawn = useCallback((targetMediaId: string, emoji: string, label = "") => {
    const id = floatSeq.current++;
    const leftPct = 14 + ((id * 29) % 68);
    setFloating(prev => [...prev.filter(item => item.mediaId === targetMediaId).slice(-10), { id, mediaId: targetMediaId, emoji, label, leftPct }]);
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      setFloating(prev => prev.filter(item => item.id !== id));
    }, 4600);
    timersRef.current.add(timer);
  }, []);

  const prepareSeek = useCallback(() => {
    lastSecRef.current = { mediaId: currentMediaIdRef.current, sec: null };
  }, []);

  const showAt = useCallback((sec: number) => {
    const targetMediaId = currentMediaIdRef.current;
    const targetSec = Math.max(0, Math.floor(sec));
    lastSecRef.current = { mediaId: targetMediaId, sec: targetSec };
    if (!showOverlay || !buckets.length) return;
    const matched = buckets
      .filter(b => b.timeSec === targetSec)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    if (!matched.length) return;
    matched.forEach((bucket, idx) => {
      const meta = REACTION_OPTIONS.find(item => item.emoji === bucket.emoji);
      const label = bucket.count > 1 ? `${meta?.label ?? ""} ×${bucket.count}` : (meta?.label ?? "");
      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer);
        if (currentMediaIdRef.current !== targetMediaId) return;
        spawn(targetMediaId, bucket.emoji, label);
      }, idx * 160);
      timersRef.current.add(timer);
    });
  }, [buckets, showOverlay, spawn]);

  useEffect(() => {
    if (!enabled || !playing || !showOverlay || !buckets.length) return;
    const prevSec = lastSecRef.current.mediaId === mediaId ? lastSecRef.current.sec : null;
    if (prevSec === currentSec) return;
    lastSecRef.current = { mediaId, sec: currentSec };

    const due = pickDueReactions(buckets, prevSec, currentSec);
    if (!due.length) return;

    due.forEach((bucket, idx) => {
      const meta = REACTION_OPTIONS.find(item => item.emoji === bucket.emoji);
      const label = bucket.count > 1 ? `${meta?.label ?? ""} ×${bucket.count}` : (meta?.label ?? "");
      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer);
        if (currentMediaIdRef.current !== mediaId) return;
        spawn(mediaId, bucket.emoji, label);
      }, idx * 160);
      timersRef.current.add(timer);
    });
  }, [buckets, currentSec, enabled, mediaId, playing, showOverlay, spawn]);

  const stamp = async (emoji: ReactionEmoji, timeSec: number) => {
    if (sending) return;
    const targetMediaId = mediaId;
    playTactileSound("pop");
    const sec = Math.max(0, Math.floor(timeSec));
    lastSecRef.current = { mediaId: targetMediaId, sec };
    const meta = REACTION_OPTIONS.find(item => item.emoji === emoji);
    if (showOverlay) spawn(targetMediaId, emoji, meta?.label ?? "");
    setSending(true);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(targetMediaId)}/reactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emoji, timeSec: sec }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast(data?.error || "리액션을 남기지 못했어요.", "error");
        return;
      }
      if (currentMediaIdRef.current !== targetMediaId) return;
      setStore(prev => ({
        mediaId: targetMediaId,
        buckets: Array.isArray(data?.reactions) ? data.reactions : (prev.mediaId === targetMediaId ? prev.buckets : []),
        total: typeof data?.total === "number" ? data.total : (prev.mediaId === targetMediaId ? prev.total : 0),
      }));
    } catch {
      toast("리액션을 저장하지 못했어요.", "error");
    } finally {
      setSending(false);
    }
  };

  return { buckets, total, showOverlay, setShowOverlay, floating: visibleFloating, stamp, prepareSeek, showAt, sending };
}

export function ReactionOverlay({ items }: { items: FloatingReaction[] }) {
  if (!items.length) return null;
  return (
    <div className={styles.overlay} aria-hidden="true">
      {items.map(item => (
        <span key={item.id} className={styles.bubble} style={{ left: `${item.leftPct}%` }}>
          <span className={styles.bubbleEmoji}>{item.emoji}</span>
          {item.label && <span className={styles.bubbleLabel}>{item.label}</span>}
        </span>
      ))}
    </div>
  );
}

export function ReactionBar({
  buckets,
  total,
  duration,
  currentTime,
  showOverlay,
  sending,
  onToggleOverlay,
  onStamp,
  onSeek,
}: {
  buckets: ReactionBucket[];
  total: number;
  duration: number;
  currentTime: number;
  showOverlay: boolean;
  sending: boolean;
  onToggleOverlay: () => void;
  onStamp: (emoji: ReactionEmoji) => void;
  onSeek: (sec: number) => void;
}) {
  const peaks = useMemo(() => {
    if (!buckets.length) return [];
    const bySec = new Map<number, { timeSec: number; count: number; topEmoji: string; topCount: number }>();
    for (const bucket of buckets) {
      const existing = bySec.get(bucket.timeSec);
      if (!existing) {
        bySec.set(bucket.timeSec, { timeSec: bucket.timeSec, count: bucket.count, topEmoji: bucket.emoji, topCount: bucket.count });
      } else {
        existing.count += bucket.count;
        if (bucket.count > existing.topCount) {
          existing.topEmoji = bucket.emoji;
          existing.topCount = bucket.count;
        }
      }
    }
    return [...bySec.values()].sort((a, b) => b.count - a.count).slice(0, 5);
  }, [buckets]);

  return (
    <section className={styles.bar} aria-label="타임스탬프 리액션">
      <div className={styles.topRow}>
        <div className={styles.buttons} role="group" aria-label="현재 시각에 리액션 남기기">
          <span className={styles.title}>지금 장면 반응</span>
          {REACTION_OPTIONS.map(option => (
            <button
              key={option.emoji}
              type="button"
              className={styles.stampBtn}
              disabled={sending}
              onClick={() => onStamp(option.emoji)}
              title={`${formatDuration(currentTime)}에 ${option.label} 찍기`}
            >
              <span>{option.emoji}</span>
              <span>{option.label}</span>
            </button>
          ))}
        </div>

        <div className={styles.meta}>
          <span className={styles.count}>누적 {total.toLocaleString("ko-KR")}개</span>
          <button
            type="button"
            className={styles.toggleBtn}
            aria-pressed={showOverlay}
            onClick={onToggleOverlay}
          >
            화면 표시 {showOverlay ? "ON" : "OFF"}
          </button>
        </div>
      </div>

      {peaks.length > 0 && (
        <div className={styles.peaks} aria-label="리액션 많은 순간 바로가기">
          <span className={styles.peaksLabel}>인기 구간</span>
          {peaks.map(peak => (
            <button
              key={peak.timeSec}
              type="button"
              className={styles.peakChip}
              onClick={() => onSeek(duration > 0 ? Math.min(duration, peak.timeSec) : peak.timeSec)}
            >
              <span>{peak.topEmoji}</span>
              <span className={styles.peakTime}>{formatDuration(peak.timeSec)}</span>
              <span className={styles.peakCount}>{peak.count}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
