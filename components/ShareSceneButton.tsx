"use client";

import { useEffect, useId, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";

export default function ShareSceneButton({ mediaId, title, origin, getTime, videoOnlyLink = false }: {
  mediaId: string;
  title: string;
  origin?: string;
  getTime: () => number;
  /** 내 파일 영상이면 메뉴 없이 영상·제목만 나오는 주소(/v/[id])도 고를 수 있다 */
  videoOnlyLink?: boolean;
}) {
  const [scene, setScene] = useState<{ seconds: number; timeLabel: string; canShare: boolean } | null>(null);
  const [videoOnly, setVideoOnly] = useState(false);
  const panelId = useId();
  const addressRef = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();

  useEffect(() => {
    if (!scene) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setScene(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [scene]);

  function toggleShare() {
    if (scene) {
      setScene(null);
      return;
    }
    const time = getTime();
    const seconds = Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0;
    setScene({ seconds, timeLabel: formatDuration(seconds), canShare: typeof navigator.share === "function" });
  }
  const sceneUrl = scene && new URL(`/${videoOnly ? "v" : "play"}/${encodeURIComponent(mediaId)}?t=${scene.seconds}`, origin ?? window.location.origin).href;

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast("현재 장면 링크를 복사했습니다.", "success");
    } catch {
      addressRef.current?.focus();
      addressRef.current?.select();
      toast("선택된 주소를 직접 복사해 주세요.", "info");
    }
  }

  async function shareLink(url: string, timeLabel: string) {
    try {
      await navigator.share({ title, text: `${title} · ${timeLabel}부터 보기`, url });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast("공유 메뉴를 열지 못했습니다. 링크 복사를 이용해 주세요.", "info");
    }
  }

  return <>
    <button type="button" className="btn btn-secondary btn-sm scene-share-button"
      aria-expanded={Boolean(scene)} aria-controls={scene ? panelId : undefined} onClick={toggleShare}>
      <Icon name="link" size={16} />이 장면 공유
    </button>
    {scene && <div id={panelId} className="scene-share-url">
      <div className="scene-share-header">
        <label htmlFor={`${panelId}-address`}>{scene.timeLabel}부터 재생되는 링크</label>
        <button type="button" className="icon-btn icon-btn-sm" aria-label="공유 링크 닫기" onClick={() => setScene(null)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {videoOnlyLink && <label className="scene-share-option">
        <input type="checkbox" checked={videoOnly} onChange={event => setVideoOnly(event.target.checked)} />
        영상만 나오게 (메뉴 없이, 로그인 없이 열림)
      </label>}
      <textarea id={`${panelId}-address`} ref={addressRef} className="input-field" rows={2}
        value={sceneUrl ?? ""} readOnly onFocus={event => event.currentTarget.select()} />
      <div className="scene-share-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => copyLink(sceneUrl ?? "")}>
          <Icon name="link" size={15} />링크 복사
        </button>
        {scene.canShare && <button type="button" className="btn btn-secondary btn-sm" onClick={() => shareLink(sceneUrl ?? "", scene.timeLabel)}>
          앱으로 공유
        </button>}
      </div>
    </div>}
  </>;
}
