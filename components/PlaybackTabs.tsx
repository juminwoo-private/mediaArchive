"use client";

import { useLayoutEffect, useState } from "react";
import Icon from "@/components/Icon";

type Panel = "next" | "scenes" | "comments" | "info";
const panelEvent = "archive:play-panel";

export function openPlaybackPanel(panel: Panel) {
  window.dispatchEvent(new CustomEvent(panelEvent, { detail: panel }));
}

type Props = { mediaId: string; hasLyrics?: boolean; hasScenes?: boolean; setSettingsOpen?: (open: boolean) => void };

export default function PlaybackTabs({ mediaId, hasLyrics, hasScenes = true, setSettingsOpen }: Props) {
  const [selection, setSelection] = useState<{ id: string; panel: Panel }>({ id: mediaId, panel: "next" });
  const active = selection.id !== mediaId || (!hasScenes && selection.panel === "scenes") ? "next" : selection.panel;

  useLayoutEffect(() => {
    function select(event: Event) {
      const panel = (event as CustomEvent<Panel>).detail;
      setSettingsOpen?.(false);
      setSelection({ id: mediaId, panel });
    }
    window.addEventListener(panelEvent, select);
    return () => window.removeEventListener(panelEvent, select);
  }, [mediaId, setSettingsOpen]);

  // A short can link straight to an outfit inside the otherwise collapsed scene panel.
  useLayoutEffect(() => {
    let frame = 0;
    function followLink() {
      if (window.location.hash !== "#outfit-panel" || !window.matchMedia("(max-width: 768px)").matches) return;
      const outfit = document.querySelector<HTMLDetailsElement>('[data-play-panel="scenes"] #outfit-panel');
      if (!outfit) return;
      openPlaybackPanel("scenes");
      outfit.open = true;
      frame = requestAnimationFrame(() => outfit.scrollIntoView({ block: "start" }));
    }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", followLink);
    };
  }, [mediaId]);

  const labels: Record<Panel, string> = {
    next: "다음 영상", scenes: hasLyrics ? "가사·장면" : "장면", comments: "댓글", info: "정보",
  };
  return <nav className="playback-tabs" aria-label="영상 세부 보기" data-panel={active}>
    {(Object.keys(labels) as Panel[]).map(panel => panel === "scenes" && !hasScenes ? null :
      <button key={panel} type="button" aria-pressed={active === panel} onClick={() => openPlaybackPanel(panel)}>
        {labels[panel]}
      </button>)}
    <button type="button" className="play-focus-exit" aria-label="집중 감상 종료" title="집중 감상 종료"
      onClick={() => window.dispatchEvent(new Event("archive:exit-focus"))}><Icon name="minimize" size={18} /></button>
  </nav>;
}
