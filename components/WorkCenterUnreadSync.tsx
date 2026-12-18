"use client";

import { useEffect } from "react";
import { afterFirstPaint } from "@/lib/after-first-paint";
import { onDownloadDone } from "@/lib/use-downloads";

const SYNC_THROTTLE_MS = 5000;

export default function WorkCenterUnreadSync({
  onUnreadChange,
}: {
  onUnreadChange: (count: number) => void;
}) {
  useEffect(() => {
    let disposed = false;
    let activeController: AbortController | null = null;
    let lastFetchAt = 0;

    function sync(force = false) {
      if (disposed || document.hidden) return;
      const now = Date.now();
      if (!force && now - lastFetchAt < SYNC_THROTTLE_MS) return;
      lastFetchAt = now;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      fetch("/api/work-center/feed", { cache: "no-store", signal: controller.signal })
        .then(res => (res.ok ? res.json() : null))
        .then((data: { unreadCount?: number } | null) => {
          if (!disposed && !controller.signal.aborted && typeof data?.unreadCount === "number") {
            onUnreadChange(data.unreadCount);
          }
        })
        .catch(() => {});
    }

    const scheduled = afterFirstPaint(() => sync(true), 250);
    const onVisibility = () => {
      if (!document.hidden) sync();
    };
    const onFocus = () => sync();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    const offDownloadDone = onDownloadDone(() => sync(true));

    return () => {
      disposed = true;
      scheduled.cancel();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      offDownloadDone();
      activeController?.abort();
    };
  }, [onUnreadChange]);

  return null;
}
