"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatDuration } from "@/lib/format-media";
import type { ManagedShareLinkView, ShareExpiryOption } from "@/lib/share-links";

const EXPIRY_LABELS: Record<ShareExpiryOption, string> = {
  "24h": "24시간",
  "7d": "7일",
  "30d": "30일",
  none: "만료 없음",
};

export default function ShareSceneButton({ mediaId, title, origin, getTime, videoOnlyLink = false }: {
  mediaId: string;
  title: string;
  origin?: string;
  getTime: () => number;
  /** 내 파일 영상이면 메뉴 없이 영상·제목만 나오는 기존 호환 주소(/v/[id]) 안내에 사용 */
  videoOnlyLink?: boolean;
}) {
  const session = useSession();
  const [scene, setScene] = useState<{ seconds: number; timeLabel: string; canShare: boolean } | null>(null);
  const [expiresIn, setExpiresIn] = useState<ShareExpiryOption>("7d");
  const [allowRelated, setAllowRelated] = useState(false);
  const [issuedLink, setIssuedLink] = useState<{ id: string; url: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [links, setLinks] = useState<ManagedShareLinkView[]>([]);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const panelId = useId();
  const addressRef = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();

  const loadLinks = useCallback(async () => {
    if (!session) return;
    try {
      const res = await fetch(`/api/share-links?mediaId=${encodeURIComponent(mediaId)}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json().catch(() => null) as { links?: ManagedShareLinkView[] } | null;
      if (Array.isArray(data?.links)) setLinks(data.links);
    } catch { /* ignore */ }
  }, [mediaId, session]);

  useEffect(() => {
    if (!scene) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setScene(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [scene]);

  useEffect(() => {
    if (!scene || !session) return;
    const controller = new AbortController();
    fetch(`/api/share-links?mediaId=${encodeURIComponent(mediaId)}`, { cache: "no-store", signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { links?: ManagedShareLinkView[] } | null) => {
        if (!controller.signal.aborted && Array.isArray(data?.links)) {
          setLinks(data.links);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [scene, session, mediaId]);

  function toggleShare() {
    if (scene) {
      setScene(null);
      return;
    }
    const time = getTime();
    const seconds = Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0;
    setIssuedLink(null);
    setScene({ seconds, timeLabel: formatDuration(seconds), canShare: typeof navigator.share === "function" });
  }

  const baseOrigin = origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const fallbackPlayUrl = scene && baseOrigin
    ? new URL(`/play/${encodeURIComponent(mediaId)}?t=${scene.seconds}`, baseOrigin).href
    : "";
  const activeUrl = session ? (issuedLink?.url ?? "") : fallbackPlayUrl;

  async function issueManagedLink() {
    if (!scene || !session || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/share-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaId,
          startSec: scene.seconds,
          allowRelated,
          expiresIn,
        }),
      });
      const data = await res.json().catch(() => null) as { path?: string; link?: ManagedShareLinkView; error?: string } | null;
      if (!res.ok || !data?.path) {
        toast(data?.error || "공유 링크를 만들지 못했습니다.", "error");
        return;
      }
      const url = new URL(
        `${data.path}${scene.seconds > 0 ? `?t=${scene.seconds}` : ""}`,
        origin ?? window.location.origin,
      ).href;
      setIssuedLink({ id: data.link?.id ?? "", url });
      toast("만료·해제 가능한 공유 링크를 발급했습니다.", "success");
      await loadLinks();
    } catch {
      toast("공유 링크 발급 중 오류가 발생했습니다.", "error");
    } finally {
      setCreating(false);
    }
  }

  async function revokeLink(id: string) {
    if (revokingId) return;
    setRevokingId(id);
    try {
      const res = await fetch(`/api/share-links/${encodeURIComponent(id)}?mediaId=${encodeURIComponent(mediaId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast("공유 링크를 해제하지 못했습니다.", "error");
        return;
      }
      setIssuedLink(current => (current?.id === id ? null : current));
      toast("공유 링크를 해제했습니다.", "success");
      await loadLinks();
    } catch {
      toast("공유 링크 해제 중 오류가 발생했습니다.", "error");
    } finally {
      setRevokingId(null);
    }
  }

  async function copyLink(url: string) {
    if (!url) return;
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
    if (!url) return;
    try {
      await navigator.share({ title, text: `${title} · ${timeLabel}부터 보기`, url });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast("공유 메뉴를 열지 못했습니다. 링크 복사를 이용해 주세요.", "info");
    }
  }

  const activeLinks = links.filter(link => link.active);

  return <>
    <button type="button" className="btn btn-secondary btn-sm scene-share-button"
      aria-expanded={Boolean(scene)} aria-controls={scene ? panelId : undefined} onClick={toggleShare}>
      <Icon name="link" size={16} />이 장면 공유
    </button>
    {scene && <div id={panelId} className="scene-share-url">
      <div className="scene-share-header">
        <label htmlFor={`${panelId}-address`}>{scene.timeLabel}부터 재생되는 공유</label>
        <button type="button" className="icon-btn icon-btn-sm" aria-label="공유 링크 닫기" title="공유 링크 닫기" onClick={() => setScene(null)}>
          <Icon name="x" size={16} />
        </button>
      </div>

      {session ? (
        <>
          <div className="scene-share-controls">
            <label className="scene-share-field">
              <span>유효 기간</span>
              <select
                className="input-field"
                value={expiresIn}
                onChange={e => setExpiresIn(e.target.value as ShareExpiryOption)}
                aria-label="공유 링크 유효 기간"
              >
                {(Object.keys(EXPIRY_LABELS) as ShareExpiryOption[]).map(opt => (
                  <option key={opt} value={opt}>{EXPIRY_LABELS[opt]}</option>
                ))}
              </select>
            </label>
            <label className="scene-share-option">
              <input type="checkbox" checked={allowRelated} onChange={event => setAllowRelated(event.target.checked)} />
              관련 공개 영상 최대 3개 함께 표시
            </label>
          </div>

          <div className="scene-share-actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={creating} onClick={() => void issueManagedLink()}>
              <Icon name="link" size={15} />{creating ? "발급 중…" : issuedLink ? "새 링크 다시 발급" : "만료·해제 링크 만들기"}
            </button>
          </div>

          {activeUrl && (
            <>
              <textarea id={`${panelId}-address`} ref={addressRef} className="input-field" rows={2}
                value={activeUrl} readOnly onFocus={event => event.currentTarget.select()} />
              <div className="scene-share-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => copyLink(activeUrl)}>
                  <Icon name="link" size={15} />링크 복사
                </button>
                {scene.canShare && <button type="button" className="btn btn-secondary btn-sm" onClick={() => shareLink(activeUrl, scene.timeLabel)}>
                  앱으로 공유
                </button>}
              </div>
            </>
          )}

          {activeLinks.length > 0 && (
            <div className="scene-share-list">
              <strong>발급된 활성 링크 ({activeLinks.length})</strong>
              <ul>
                {activeLinks.slice(0, 5).map(item => (
                  <li key={item.id}>
                    <span>
                      {formatDuration(item.startSec)}부터 ·{" "}
                      {item.expiresAt
                        ? `${new Date(item.expiresAt).toLocaleDateString("ko-KR")} 만료`
                        : "만료 없음"}
                      {item.allowRelated ? " · 관련 영상 허용" : ""}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={revokingId === item.id}
                      onClick={() => void revokeLink(item.id)}
                    >
                      {revokingId === item.id ? "해제 중…" : "해제"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="scene-share-note">
            기존 공개 주소({videoOnlyLink ? "/v/[id], /play/[id]" : "/play/[id]"})는 호환을 위해 별도 유지되며, 새 링크를 해제해도 기존 공개 주소 접근은 유지됩니다. 메신저 미리보기 캐시는 해제 후에도 남을 수 있고 외부 접속이 불가한 주소에서는 미리보기가 표시되지 않습니다.
          </p>
        </>
      ) : (
        <>
          <textarea id={`${panelId}-address`} ref={addressRef} className="input-field" rows={2}
            value={activeUrl} readOnly onFocus={event => event.currentTarget.select()} />
          <div className="scene-share-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => copyLink(activeUrl)}>
              <Icon name="link" size={15} />링크 복사
            </button>
            {scene.canShare && <button type="button" className="btn btn-secondary btn-sm" onClick={() => shareLink(activeUrl, scene.timeLabel)}>
              앱으로 공유
            </button>}
          </div>
        </>
      )}
    </div>}
  </>;
}
