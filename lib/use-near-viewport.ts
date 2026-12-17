"use client";

import { useCallback, useState } from "react";

/** Keep the target mounted so anchors and dimensions are available before its images. */
export function useNearViewport<T extends HTMLElement>(enabled = true) {
  const [entered, setEntered] = useState(false);
  const observe = useCallback((target: T | null) => {
    if (!enabled || entered || !target) return;
    if (typeof IntersectionObserver === "undefined") {
      setEntered(true);
      return;
    }

    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setEntered(true);
      observer.disconnect();
    }, { rootMargin: "240px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [enabled, entered]);

  return { observe, ready: !enabled || entered };
}
