"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import { useMinimizePlayer, usePlayerDisplay, usePlayerPip } from "@/components/PersistentPlayer";

export default function PlaybackTopTools({ mediaId }: { mediaId: string }) {
  const minimize = useMinimizePlayer();
  const togglePip = usePlayerPip();
  const { pipActive, enterFullscreen } = usePlayerDisplay();
  const toast = useToast();
  const viewer = useSession();
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused = focusedId === mediaId;
  useEffect(() => {
    const toggle = () => setFocusedId(current => current === mediaId ? null : mediaId);
    window.addEventListener("archive:toggle-focus", toggle);
    return () => window.removeEventListener("archive:toggle-focus", toggle);
  }, [mediaId]);
  useEffect(() => {
    if (!focused) return;
    function exit() { setFocusedId(null); }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector("dialog[open], :fullscreen, .is-pseudo-fullscreen")) exit();
    }
    function reveal(event: MouseEvent) {
      const node = event.target;
      if (node instanceof Element && node.closest(".play-info, .cinema-video-stage") &&
        !node.closest("button, a, input, select, video, [role=button]")) exit();
    }
    window.addEventListener("archive:exit-focus", exit);
    window.addEventListener("keydown", onKey);
    document.addEventListener("click", reveal);
    return () => {
      window.removeEventListener("archive:exit-focus", exit);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("click", reveal);
    };
  }, [focused]);
  return <div className="play-top-tools" data-focused={focused} role="group" aria-label="화면 보기 방식">
    {viewer?.secretMode && <span aria-label="시크릿 켜짐" title="시크릿 켜짐"><Icon name="lock" size={16} /></span>}
    <button type="button" className="play-display-btn play-pip" title="화면 속 화면" aria-label="팝업 · 화면 속 화면" aria-pressed={pipActive}
      onClick={() => {
        if (togglePip?.()) return;
        minimize?.();
        toast("이 환경에서는 보관함 안의 작은 창으로 재생합니다.", "info");
      }}>
      <Icon name="pictureInPicture" size={22} />팝업
    </button>
    <button type="button" className="play-display-btn" onClick={minimize} title="보관함 안의 작은 창으로 최소화">
      <Icon name="minimize" size={22} />최소화
    </button>
    <button type="button" className="play-display-btn" title="전체화면으로 보기" onClick={() => {
      if (pipActive) toast("팝업을 닫은 뒤 전체화면을 열어 주세요.", "info");
      else if (!enterFullscreen?.()) toast("지금은 전체화면을 열 수 없습니다.", "info");
    }}>
      <Icon name="maximize" size={22} />전체화면
    </button>
  </div>;
}
