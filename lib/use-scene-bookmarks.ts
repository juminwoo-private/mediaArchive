"use client";

import { useEffect, useState } from "react";
import { isSceneMediaId, legacyBookmarkPrefix, legacySceneTimes, sceneBookmarkApi } from "@/lib/scene-bookmark-data";

function snapshot(key: string) {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

export async function migrateSceneBookmarks(accountId: string, mediaId?: string, signal?: AbortSignal) {
  const prefix = `${legacyBookmarkPrefix}${accountId}:`;
  let keys: string[];
  try {
    keys = mediaId ? [prefix + mediaId] : Object.keys(localStorage).filter(key => key.startsWith(prefix));
  } catch { return false; }
  const entries = keys.flatMap(key => {
    const source = snapshot(key);
    const times = legacySceneTimes(source);
    const id = key.slice(prefix.length);
    return isSceneMediaId(id) && times.length > 0 ? [{ key, mediaId: id, source, times }] : [];
  });
  let changed = false;
  for (let i = 0; i < entries.length && !signal?.aborted; i += 20) {
    const batch = entries.slice(i, i + 20);
    const accepted = new Set(batch.map(item => item.mediaId));
    for (let offset = 0; offset < Math.max(...batch.map(item => item.times.length)); offset += 100) {
      const items = batch.filter(item => accepted.has(item.mediaId) && item.times.length > offset)
        .map(item => ({ mediaId: item.mediaId, times: item.times.slice(offset, offset + 100) }));
      if (!items.length) break;
      const response = await fetch(sceneBookmarkApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, items }),
        signal,
      });
      if (!response.ok) throw new Error("기존 장면을 가져오지 못했습니다.");
      const { imported }: { imported: string[] } = await response.json();
      const importedIds = new Set(imported);
      for (const item of items) if (!importedIds.has(item.mediaId)) accepted.delete(item.mediaId);
    }
    if (signal?.aborted) return changed;
    for (const item of batch) {
      if (!accepted.has(item.mediaId)) continue;
      changed = true;
      // Keep bookmark data edited in another tab during import.
      if (snapshot(item.key) !== item.source) continue;
      try { localStorage.removeItem(item.key); } catch { /* The server copy is already saved. */ }
    }
  }
  return changed;
}

export async function setSceneBookmark(accountId: string, mediaId: string, timeSec: number, saved: boolean) {
  const response = await fetch(sceneBookmarkApi, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, mediaId, timeSec, saved }),
  });
  if (!response.ok) throw new Error("장면을 저장하지 못했습니다.");
  const { times }: { times: number[] } = await response.json();
  return times;
}

export function useSceneBookmarks(bookmarkKey?: string) {
  const [accountId, mediaId] = bookmarkKey?.split(":", 2) ?? [];
  const [state, setState] = useState<{ key: string; times: number[]; busy?: boolean; message?: string }>();
  const current = state?.key === bookmarkKey ? state : undefined;
  useEffect(() => {
    if (!accountId || !mediaId || !bookmarkKey) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const legacy = legacySceneTimes(snapshot(legacyBookmarkPrefix + bookmarkKey));
      await migrateSceneBookmarks(accountId, mediaId, signal).catch(() => false);
      const query = new URLSearchParams({ accountId, mediaId });
      try {
        const response = await fetch(`${sceneBookmarkApi}?${query}`, { cache: "no-store", signal });
        if (!response.ok) throw new Error();
        const { times }: { times: number[] } = await response.json();
        if (!signal.aborted) setState({ key: bookmarkKey, times });
      } catch {
        if (!signal.aborted) setState({ key: bookmarkKey, times: legacy, message: "저장한 장면을 불러오지 못했습니다." });
      }
    })();
    return () => controller.abort();
  }, [accountId, mediaId, bookmarkKey]);

  const update = async (timeSec: number, saved: boolean) => {
    if (!accountId || !mediaId || !current || current.busy) return;
    setState({ ...current, busy: true, message: undefined });
    try {
      const times = await setSceneBookmark(accountId, mediaId, timeSec, saved);
      setState(state => state?.key === current.key ? { key: current.key, times } : state);
    } catch {
      setState(state => state?.key === current.key ? {
        ...current, message: saved ? "장면을 저장하지 못했습니다." : "장면을 삭제하지 못했습니다.",
      } : state);
    }
  };
  return { times: current?.times ?? [], pending: !current || current.busy, message: current?.message, update };
}
