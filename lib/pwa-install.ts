"use client";

export interface PwaSupportInput {
  isSecureContext: boolean;
  isStandalone: boolean;
  hasDeferredPrompt: boolean;
  isIosSafari: boolean;
  dismissed: boolean;
}

export type PwaInstallMode = "prompt" | "ios-hint" | "hidden";

export const PWA_INSTALL_DISMISSED_KEY = "mediaArchive:pwa-install-dismissed:v1";
export const PWA_SAVE_EVENT = "mediaArchive:pwa-save-success";

/**
 * 지원되는 HTTPS 환경에서만 모바일 설치 안내 상태를 판별한다.
 * 이미 설치됐거나(standalone), HTTP 일반 주소이거나, 사용자가 닫은 경우 숨긴다.
 */
export function evaluatePwaInstallSupport(input: PwaSupportInput): PwaInstallMode {
  if (!input.isSecureContext || input.isStandalone || input.dismissed) {
    return "hidden";
  }
  if (input.hasDeferredPrompt) return "prompt";
  if (input.isIosSafari) return "ios-hint";
  return "hidden";
}

export function isIosSafariBrowser(userAgent: string, maxTouchPoints = 0): boolean {
  const isIos = /iphone|ipad|ipod/i.test(userAgent) || (/macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (!isIos) return false;
  const isWebKit = /safari/i.test(userAgent) && !/crios|fxios|edgios|opios|whale/i.test(userAgent);
  return isWebKit;
}

export function notifyPwaSaveSuccess(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(PWA_SAVE_EVENT));
  } catch { /* ignore */ }
}

/**
 * 로그아웃 시 서비스 워커가 보관할 수 있는 캐시를 비우고 현재 기기의 푸시 구독을 정리해
 * 다음 사용자에게 이전 계정 자료나 알림이 남지 않도록 한다.
 */
export async function cleanupPwaOnLogout(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.active?.postMessage({ type: "CLEAR_USER_CACHES" });
    if (registration && "pushManager" in registration) {
      const sub = await registration.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscription", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
    }
  } catch { /* ignore cleanup failures on unsupported contexts */ }
}
