"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import {
  PWA_INSTALL_DISMISSED_KEY,
  PWA_SAVE_EVENT,
  evaluatePwaInstallSupport,
  isIosSafariBrowser,
  type PwaInstallMode,
} from "@/lib/pwa-install";
import styles from "./PwaInstallPrompt.module.css";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function PwaInstallPrompt() {
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [hasDeferredPrompt, setHasDeferredPrompt] = useState(false);
  const [saveTriggered, setSaveTriggered] = useState(false);
  const [mode, setMode] = useState<PwaInstallMode>("hidden");
  const [installing, setInstalling] = useState(false);

  const recompute = useCallback((promptAvailable: boolean) => {
    if (typeof window === "undefined") return;
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY) === "1";
    } catch { /* ignore */ }
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches === true
      || Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    const nextMode = evaluatePwaInstallSupport({
      isSecureContext: Boolean(window.isSecureContext),
      isStandalone: standalone,
      hasDeferredPrompt: promptAvailable,
      isIosSafari: isIosSafariBrowser(window.navigator.userAgent, window.navigator.maxTouchPoints ?? 0),
      dismissed,
    });
    setMode(nextMode);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (window.isSecureContext && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferredPromptRef.current = event as BeforeInstallPromptEvent;
      setHasDeferredPrompt(true);
      recompute(true);
    };
    const onAppInstalled = () => {
      deferredPromptRef.current = null;
      setHasDeferredPrompt(false);
      setMode("hidden");
    };
    const onSaveSuccess = () => {
      setSaveTriggered(true);
      recompute(Boolean(deferredPromptRef.current));
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);
    window.addEventListener(PWA_SAVE_EVENT, onSaveSuccess);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
      window.removeEventListener(PWA_SAVE_EVENT, onSaveSuccess);
    };
  }, [recompute]);

  const dismiss = () => {
    try {
      window.localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, "1");
    } catch { /* ignore */ }
    setMode("hidden");
  };

  const installNow = async () => {
    const promptEvent = deferredPromptRef.current;
    if (!promptEvent || installing) return;
    setInstalling(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") {
        deferredPromptRef.current = null;
        setHasDeferredPrompt(false);
        setMode("hidden");
      } else {
        dismiss();
      }
    } catch {
      dismiss();
    } finally {
      setInstalling(false);
    }
  };

  if (!saveTriggered || mode === "hidden") return null;

  return (
    <aside className={styles.banner} role="dialog" aria-label="앱 설치 안내">
      <div className={styles.body}>
        <Icon name="smartphone" size={20} className={styles.icon} />
        <div className={styles.text}>
          <strong>홈 화면에 앱으로 추가해 보세요</strong>
          <p>
            {mode === "prompt" && hasDeferredPrompt
              ? "설치해 두면 다음 방문 때 전체 화면 앱처럼 바로 열 수 있어요."
              : "Safari 하단 공유 버튼(□↑)을 누른 뒤 '홈 화면에 추가'를 선택하면 앱처럼 열 수 있어요."}
          </p>
        </div>
      </div>
      <div className={styles.actions}>
        {mode === "prompt" && hasDeferredPrompt && (
          <button type="button" className="btn btn-primary btn-sm" disabled={installing} onClick={() => void installNow()}>
            {installing ? "설치 중…" : "앱 설치"}
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={dismiss}>
          다시 보지 않기
        </button>
      </div>
    </aside>
  );
}
