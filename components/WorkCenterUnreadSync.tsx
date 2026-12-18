"use client";

import { useEffect } from "react";
import { afterFirstPaint } from "@/lib/after-first-paint";

export default function WorkCenterUnreadSync({
  onUnreadChange,
}: {
  onUnreadChange: (count: number) => void;
}) {
  useEffect(() => {
    const controller = new AbortController();
    const scheduled = afterFirstPaint(() => {
      if (document.hidden) return;
      fetch("/api/work-center/feed", { cache: "no-store", signal: controller.signal })
        .then(res => (res.ok ? res.json() : null))
        .then((data: { unreadCount?: number } | null) => {
          if (!controller.signal.aborted && typeof data?.unreadCount === "number") {
            onUnreadChange(data.unreadCount);
          }
        })
        .catch(() => {});
    }, 250);
    return () => {
      scheduled.cancel();
      controller.abort();
    };
  }, [onUnreadChange]);

  return null;
}
