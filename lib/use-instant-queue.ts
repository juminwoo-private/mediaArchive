"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { QueueWindowItem } from "@/lib/play-queue";
import { sanitizeQueueIds } from "@/lib/instant-queue";

const CHANGE_EVENT = "media-archive:instant-queue";
const emptySnapshot = () => "[]";

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(CHANGE_EVENT, listener);
  };
}

const keyFor = (owner: string) => `media-archive:instant-queue:${owner}`;
export const instantQueueOwner = (session?: { id: string; secretMode?: boolean } | null) =>
  session ? `${session.id}:${session.secretMode ? "secret" : "standard"}` : undefined;
function read(owner?: string) {
  try { return owner ? localStorage.getItem(keyFor(owner)) ?? "[]" : "[]"; }
  catch { return "[]"; }
}

function parse(snapshot: string) {
  try { return sanitizeQueueIds(JSON.parse(snapshot)); }
  catch { return []; }
}

export function changeInstantQueue(owner: string, update: (ids: string[]) => string[]) {
  try {
    localStorage.setItem(keyFor(owner), JSON.stringify(sanitizeQueueIds(update(parse(read(owner))))));
    window.dispatchEvent(new Event(CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function useInstantQueue(owner?: string) {
  const raw = useSyncExternalStore(subscribe, () => read(owner), emptySnapshot);
  const ids = useMemo(() => parse(raw), [raw]);
  const [attempt, retry] = useState(0);
  const [response, setResponse] = useState<{ owner: string; raw: string; items: QueueWindowItem[]; error?: boolean; attempt: number }>();
  useEffect(() => {
    if (!owner || !ids.length) return;
    const controller = new AbortController();
    fetch("/api/instant-queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
      signal: controller.signal,
    }).then(async result => {
      if (!result.ok) throw new Error("Unable to resolve queue");
      const data = await result.json();
      if (!controller.signal.aborted) setResponse({ owner, raw, items: data.items, attempt });
    }).catch(() => {
      if (!controller.signal.aborted) setResponse(previous => ({
        owner, raw, items: previous?.owner === owner ? previous.items : [], error: true, attempt,
      }));
    });
    return () => controller.abort();
  }, [owner, ids, raw, attempt]);

  const items = useMemo(() => response?.owner === owner && response
    ? ids.flatMap(id => response.items.find(item => item.id === id) ?? []) : [], [ids, owner, response]);
  const settled = response?.owner === owner && response?.raw === raw && response?.attempt === attempt;
  const error = settled && response?.error;
  const ready = ids.length === 0 || (settled && !error);
  return { ids, items, ready, error, retry: () => retry(value => value + 1) };
}
