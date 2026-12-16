"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const delays = [3000, 7000, 15000];

export default function StorageRetry({ mediaId, offline }: { mediaId: string; offline: boolean }) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [manual, setManual] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!manual && (!offline || attempt >= delays.length)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setChecking(true);
      const result = await fetch(`/api/media/${encodeURIComponent(mediaId)}/availability`, {
        cache: "no-store", signal: controller.signal,
      }).then(response => response.ok ? response.json() : null).catch(() => null);
      if (controller.signal.aborted) return;
      setChecking(false);
      setManual(false);
      setAttempt(value => value + 1);
      if (result && (result.status === "available" || (result.status === "missing" && offline))) router.refresh();
    }, manual ? 0 : delays[attempt]);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [mediaId, offline, attempt, manual, router]);

  return <button className="btn btn-secondary" type="button" disabled={checking || manual}
    onClick={() => setManual(true)} aria-live="polite">
    {checking ? "연결 확인 중…" : offline && attempt < delays.length
      ? `지금 다시 연결 · 자동 재시도 대기 ${attempt + 1}/${delays.length}`
      : attempt ? "연결되지 않음 · 다시 확인" : "다시 확인"}
  </button>;
}
