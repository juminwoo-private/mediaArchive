"use client";

import { useLayoutEffect } from "react";

/** The catalogue streams in after the route's initial fragment scroll. */
export default function AlbumPanelPosition() {
  useLayoutEffect(() => {
    if (window.location.hash !== "#artist-albums") return;
    const panel = document.getElementById("artist-albums");
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);
  return null;
}
