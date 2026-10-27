"use client";

import "@/lib/fetch-polyfill";

import { createContext, useContext, useEffect, useState } from "react";
import { ToastProvider } from "@/components/Toast";
import { PersistentPlayerProvider } from "@/components/PersistentPlayer";

export interface Session {
  id: string;
  username: string;
  role: string;
  secretMode?: boolean;
}

// undefined: 확인 중 · null: 비로그인 · Session: 로그인 — 확인 중에 "권한 없음"이 깜빡이지 않도록 구분한다.
export type SessionState = Session | null | undefined;

export const SessionContext = createContext<SessionState>(undefined);

export const useSession = () => useContext(SessionContext);

export default function Providers({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<SessionState>(undefined);

  useEffect(() => {
    fetch("/api/auth/session", { headers: { "ngrok-skip-browser-warning": "true", "Cache-Control": "no-cache" }, cache: "no-store" })
      .then(res => res.json())
      .then(data => setSession(data.session ?? null))
      .catch(() => setSession(null));
  }, []);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === "media-privacy-change") window.location.replace("/");
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", restored);
    return () => { window.removeEventListener("storage", changed); window.removeEventListener("pageshow", restored); };
  }, []);

  return (
    <SessionContext.Provider value={session}>
      <ToastProvider>
        <PersistentPlayerProvider>{children}</PersistentPlayerProvider>
      </ToastProvider>
    </SessionContext.Provider>
  );
}
