"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import type { WebPushNewsKind } from "@/lib/web-push";
import styles from "./WebPushSettings.module.css";

interface PushStatusResponse {
  configured: boolean;
  publicKey: string | null;
  preferences: {
    enabled: boolean;
    artistIds: string[];
    kinds: WebPushNewsKind[];
    lastSentDay: string | null;
  };
  devices: { id: string; deviceLabel: string; createdAt: string }[];
  followedArtists: { id: string; name: string }[];
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

const KIND_LABELS: { value: WebPushNewsKind; label: string }[] = [
  { value: "artist-new", label: "관심 가수 새 영상" },
  { value: "stage-missing", label: "새로 확인된 미보유 무대" },
];

export default function WebPushSettings({ refreshKey = 0 }: { refreshKey?: number }) {
  const session = useSession();
  const [data, setData] = useState<PushStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [hasBrowserSub, setHasBrowserSub] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const supportsPush =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window;

  const permission =
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "default";

  const refresh = useCallback(async (signal?: AbortSignal): Promise<PushStatusResponse | null> => {
    try {
      const res = await fetch("/api/push", { cache: "no-store", signal });
      if (!res.ok) return null;
      const body = await res.json() as PushStatusResponse;
      if (signal?.aborted) return null;
      setData(body);
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (!signal?.aborted) setHasBrowserSub(Boolean(sub));
      }
      return body;
    } catch {
      return null;
    }
    finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    fetch("/api/push", { cache: "no-store", signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(async (body: PushStatusResponse | null) => {
        if (controller.signal.aborted || !body) return;
        setData(body);
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (!controller.signal.aborted) setHasBrowserSub(Boolean(sub));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [session, refreshKey]);

  if (!session) return null;

  const prefs = data?.preferences ?? {
    enabled: false,
    artistIds: [],
    kinds: ["artist-new", "stage-missing"] as WebPushNewsKind[],
    lastSentDay: null,
  };

  async function updatePrefs(patch: Partial<PushStatusResponse["preferences"]>) {
    if (busy || !data) return;
    setBusy(true);
    setMessage(null);
    const next = {
      enabled: patch.enabled ?? prefs.enabled,
      artistIds: patch.artistIds ?? prefs.artistIds,
      kinds: patch.kinds ?? prefs.kinds,
    };
    try {
      const res = await fetch("/api/push", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!res.ok) throw new Error();
      const body = await res.json() as { preferences: PushStatusResponse["preferences"] };
      setData(prev => (prev ? { ...prev, preferences: body.preferences } : prev));
    } catch {
      setMessage({ type: "error", text: "알림 설정을 저장하지 못했습니다." });
    } finally {
      setBusy(false);
    }
  }

  function toggleArtist(artistId: string) {
    const exists = prefs.artistIds.includes(artistId);
    const nextIds = exists ? prefs.artistIds.filter(id => id !== artistId) : [...prefs.artistIds, artistId];
    void updatePrefs({ artistIds: nextIds });
  }

  function toggleKind(kind: WebPushNewsKind) {
    const exists = prefs.kinds.includes(kind);
    const nextKinds = exists ? prefs.kinds.filter(k => k !== kind) : [...prefs.kinds, kind];
    void updatePrefs({ kinds: nextKinds });
  }

  async function subscribeThisDevice() {
    if (!data?.configured || !data.publicKey || !supportsPush || busy) return;
    if (!prefs.artistIds.length || !prefs.kinds.length) {
      setMessage({ type: "error", text: "먼저 알림받을 가수와 종류를 각각 1개 이상 선택해 주세요." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setMessage({ type: "error", text: "브라우저 알림 권한이 거부되었습니다. 브라우저 사이트 설정에서 허용할 수 있습니다." });
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const appKey = urlBase64ToUint8Array(data.publicKey);
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appKey.buffer as ArrayBuffer,
      });
      const raw = sub.toJSON();
      const res = await fetch("/api/push/subscription", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          keys: raw.keys,
          deviceLabel: navigator.userAgent.includes("Mobile") ? "모바일 브라우저" : "데스크톱 브라우저",
        }),
      });
      if (!res.ok) throw new Error();
      const prefRes = await fetch("/api/push", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true, artistIds: prefs.artistIds, kinds: prefs.kinds }),
      });
      if (!prefRes.ok) throw new Error();
      setHasBrowserSub(true);
      await refresh();
      setMessage({ type: "success", text: "이 기기에 선택형 웹 푸시 알림을 켰습니다. 하루 최대 1회 요약으로 전달됩니다." });
    } catch {
      setMessage({ type: "error", text: "기기 푸시 구독을 등록하지 못했습니다." });
    } finally {
      setBusy(false);
    }
  }

  async function unsubscribeDevice(all: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      let endpoint: string | undefined;
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          endpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => {});
        }
      }
      if (all || endpoint) {
        const delRes = await fetch("/api/push/subscription", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(all ? { all: true } : { endpoint }),
        });
        if (!delRes.ok) throw new Error();
      }
      const nextStatus = await refresh();
      const remainingCount = nextStatus ? nextStatus.devices.length : (data?.devices.length ?? 0);
      if (all || (remainingCount === 0 && prefs.enabled)) {
        const prefRes = await fetch("/api/push", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: false }),
        });
        if (!prefRes.ok) throw new Error();
        await refresh();
      }
      setHasBrowserSub(false);
      setMessage({ type: "success", text: all ? "모든 기기의 웹 푸시 구독을 해제했습니다." : "이 기기의 웹 푸시 구독을 해제했습니다." });
    } catch {
      setMessage({ type: "error", text: "푸시 구독을 해제하지 못했습니다." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" id="web-push-settings" aria-labelledby="web-push-settings-title">
      <div className="card-header">
        <div>
          <h2 className="card-title" id="web-push-settings-title">
            <Icon name="bell" size={18} />
            웹 푸시 알림 (선택)
          </h2>
          <p className="card-desc">
            기본 상태는 꺼짐입니다. 관심 가수와 알림 종류를 고른 뒤 기기를 등록하면 하루 최대 1회 비민감 요약만 보냅니다.
          </p>
        </div>
        <span className={styles.stateBadge} data-active={prefs.enabled ? "true" : undefined}>
          {prefs.enabled ? "켜짐" : "꺼짐"}
        </span>
      </div>

      <div className={`card-body ${styles.body}`}>
        {loading ? (
          <p className="field-hint">웹 푸시 설정을 불러오는 중…</p>
        ) : (
          <>
            {!data?.configured && (
              <div className="alert alert-warning" role="status">
                <Icon name="info" size={18} />
                <div className="alert-body">
                  서버 푸시 키(`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`)가 아직 설정되지 않았습니다. 앱 내부 <strong>내 소식</strong> 알림창은 설정과 무관하게 계속 정상 동작합니다.
                </div>
              </div>
            )}

            {data?.configured && !supportsPush && (
              <div className="alert alert-warning" role="status">
                <Icon name="info" size={18} />
                <div className="alert-body">
                  현재 접속 환경에서는 브라우저 웹 푸시를 사용할 수 없습니다. HTTPS 주소(예: Tailscale Funnel·Cloudflare Tunnel)에서 접속해 등록하세요.
                </div>
              </div>
            )}

            <div className={styles.group}>
              <strong>1. 알림받을 종류</strong>
              <div className={styles.checks}>
                {KIND_LABELS.map(item => (
                  <label key={item.value} className={styles.check}>
                    <input
                      type="checkbox"
                      checked={prefs.kinds.includes(item.value)}
                      disabled={busy}
                      onChange={() => toggleKind(item.value)}
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className={styles.group}>
              <strong>2. 알림받을 관심 가수 ({data?.followedArtists.length ?? 0}명 팔로우 중)</strong>
              {!data?.followedArtists.length ? (
                <p className="field-hint">먼저 관심 가수를 선택하면 이곳에서 푸시 수신 대상을 고를 수 있습니다.</p>
              ) : (
                <div className={styles.checks}>
                  {data.followedArtists.map(artist => (
                    <label key={artist.id} className={styles.check}>
                      <input
                        type="checkbox"
                        checked={prefs.artistIds.includes(artist.id)}
                        disabled={busy}
                        onChange={() => toggleArtist(artist.id)}
                      />
                      <span>{artist.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.metaRow}>
              <span>등록된 기기: <strong>{data?.devices.length ?? 0}대</strong></span>
              {permission === "denied" && <span className={styles.denied}>브라우저 권한 거부됨</span>}
            </div>

            {message && (
              <div className={`alert alert-${message.type}`} role={message.type === "error" ? "alert" : "status"}>
                <Icon name={message.type === "success" ? "checkCircle" : "alertCircle"} size={18} />
                <div className="alert-body">{message.text}</div>
              </div>
            )}

            <div className={styles.actions}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !data?.configured || !supportsPush}
                onClick={() => void subscribeThisDevice()}
              >
                <Icon name="bell" size={16} />
                {hasBrowserSub ? "이 기기 알림 설정 갱신" : "이 기기에서 알림 받기"}
              </button>
              {(hasBrowserSub || (data?.devices.length ?? 0) > 0) && (
                <>
                  {hasBrowserSub && (
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void unsubscribeDevice(false)}>
                      이 기기 구독 해제
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void unsubscribeDevice(true)}>
                    모든 기기 끄기
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
