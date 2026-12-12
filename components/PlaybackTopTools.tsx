"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import { useMinimizePlayer, usePlayerPip } from "@/components/PersistentPlayer";

export default function PlaybackTopTools({ mediaId }: { mediaId: string }) {
  const minimize = useMinimizePlayer();
  const togglePip = usePlayerPip();
  const toast = useToast();
  const viewer = useSession();
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused = focusedId === mediaId;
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
  return <div className="play-top-tools" data-focused={focused}>
    {viewer?.secretMode && <span aria-label="시크릿 켜짐" title="시크릿 켜짐"><Icon name="lock" size={16} /></span>}
    <button type="button" className="btn btn-ghost btn-sm play-minimize play-pip" title="화면 속 화면"
      onClick={() => {
        if (togglePip?.()) return;
        minimize?.();
        toast("이 환경에서는 보관함 안의 작은 창으로 재생합니다.", "info");
      }}>
      <Icon name="pictureInPicture" size={18} />화면 속 화면
    </button>
    <button type="button" className="icon-btn play-minimize" onClick={minimize} title="작은 창" aria-label="작은 창">
      <Icon name="minimize" size={19} />
    </button>
    <button type="button" className="icon-btn" aria-pressed={focused} title="집중 감상" aria-label="집중 감상"
      onClick={() => setFocusedId(focused ? null : mediaId)}><Icon name="theater" size={20} /></button>
  </div>;
}
