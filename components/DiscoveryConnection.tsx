"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import type { DiscoveryQuota } from "@/lib/discovery-shared";

export interface DiscoveryConnectionStatus { youtubeConfigured: boolean; aiConfigured: boolean; quota?: DiscoveryQuota; }

export default function DiscoveryConnection({ initialStatus }: { initialStatus?: DiscoveryConnectionStatus }) {
  const session = useSession();
  const [status, setStatus] = useState(initialStatus);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    let pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true;
      void fetch("/api/discover", { cache: "no-store", signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error("연결 상태를 확인하지 못했습니다.");
        return res.json();
      })
      .then(data => { if (!controller.signal.aborted) { setStatus(data); setError(""); } })
      .catch(() => { if (!controller.signal.aborted) setError("연결 상태를 확인하지 못했습니다. 새로고침해 주세요."); })
      .finally(() => { pending = false; });
    };
    refresh();
    const timer = setInterval(refresh, 15_000);
    window.addEventListener("discovery-quota-changed", refresh);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("discovery-quota-changed", refresh); };
  }, [initialStatus, session]);
  if (!initialStatus && !session) return null;
  return (
    <section className="card discovery-connection" id="discovery-connection">
      <div className="card-header"><div>
        <h2 className="card-title"><Icon name="link" size={18} />외부 영상 검색 연결</h2>
        <p className="card-desc">YouTube 검색과 Gemini 한국어 요약 · 일일 사용량 및 호출 차단</p>
      </div></div>
      <div className="card-body">
        {error ? <p role="alert">{error}</p> : status ? <div className="discovery-status">
          <span><Icon name={status.youtubeConfigured ? "checkCircle" : "alertCircle"} size={16} />YouTube 검색: {status.youtubeConfigured ? "키 설정됨" : "키 설정 필요"}</span>
          <span><Icon name={status.aiConfigured ? "checkCircle" : "info"} size={16} />Gemini 한국어 요약: {status.aiConfigured ? "키 설정됨" : "미설정 · 설명 원문 표시"}</span>
        </div> : <p className="field-hint">연결 상태 확인 중...</p>}
        <p className="field-hint">키 설정 여부를 표시하며 실제 연결 성공 여부는 검색 시 확인합니다.</p>
        {status?.quota && <div className="discovery-quota" aria-live="polite">
          {(["gemini", "youtube"] as const).map(provider => {
            const usage = status.quota![provider];
            return <div key={provider} className="discovery-quota-row">
              <strong>{provider === "gemini" ? "Gemini 요약" : "YouTube 검색"}</strong>
              <span>오늘 {usage.used.toLocaleString()} / {usage.limit.toLocaleString()}회 · 남은 {usage.remaining.toLocaleString()}회</span>
              <span>{usage.providerBlocked ? "제공자 한도 초과 · 오늘 호출 차단" : usage.limit === 0 ? "한도 미설정 · 외부 호출 차단" : !usage.available ? "일일 한도 소진 · 외부 호출 차단" : "외부 호출 가능"}</span>
            </div>;
          })}
          <p className="field-hint">프로그램에서 집계한 사용량과 설정한 보호 한도입니다. Google 계정의 실제 남은 무료 할당량은 자동 조회하지 않으며, 다른 앱의 사용량은 포함하지 않습니다. 태평양 시간 자정에 초기화됩니다.</p>
          <p className="field-hint"><a href="https://aistudio.google.com/usage?tab=rate-limit" target="_blank" rel="noopener noreferrer">Google AI Studio에서 실제 무료 한도 확인</a></p>
        </div>}
        {session?.role === "ADMIN" && <details className="discovery-setup">
          <summary>API 연결 설정 방법</summary>
          <p>프로그램 폴더의 <code>.env</code>에 아래 값을 추가한 뒤 서버를 다시 시작하세요. 키는 이 화면에 입력하거나 공개하지 않습니다.</p>
          <pre>YOUTUBE_API_KEY=발급받은_YouTube_키{"\n"}GEMINI_API_KEY=발급받은_Gemini_키{"\n"}GEMINI_SUMMARY_MODEL=gemini-2.5-flash-lite{"\n"}GEMINI_FREE_DAILY_LIMIT=10{"\n"}YOUTUBE_FREE_DAILY_LIMIT=100</pre>
          <p>Gemini는 결제가 연결되지 않은 무료 등급 프로젝트의 키를 사용하세요. 일일 한도 10회는 설정 예시이며, 실제 무료 할당량 이하로 설정해야 합니다. 한도 설정이 없으면 외부 요약 호출을 차단합니다.</p>
          <p>한도에 도달하거나 제공자가 할당량 초과를 알리면 외부 호출을 차단하고 설명 원문을 표시합니다. 이미 생성한 캐시 요약은 추가 호출 없이 이용할 수 있습니다.</p>
          <p><a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer">YouTube Data API 사용 설정</a> · <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Gemini API 키 발급</a></p>
        </details>}
      </div>
    </section>
  );
}
