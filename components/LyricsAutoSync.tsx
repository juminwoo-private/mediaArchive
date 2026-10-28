"use client";

import { useEffect, useState } from "react";
import type { ParsedLyrics } from "@/lib/lyrics";
import type { LyricsAlignment } from "@/lib/lyrics-alignment";

interface Info {
  available: boolean; precisionAvailable: boolean; vocalAvailable?: boolean; precision: boolean; id: string; status: "none" | "queued" | "running" | "done" | "failed" | "cancelled";
  sourceLyrics: string; progress: number; notice: string; result: LyricsAlignment | null;
}
export default function LyricsAutoSync({ mediaId, lyrics, onApply }: { mediaId: string; lyrics: ParsedLyrics; onApply: (value: string) => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fillEstimates, setFillEstimates] = useState(true);
  const active = info?.status === "queued" || info?.status === "running";
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/media/${mediaId}/lyrics-sync`, { signal: controller.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "음성 분석 상태를 확인하지 못했습니다.");
        if (controller.signal.aborted) return;
        setInfo(data); setError("");
        if (["queued", "running"].includes(data.status)) timer = setTimeout(refresh, 2000);
      } catch (error) {
        if (!controller.signal.aborted) { setError((error as Error).message); timer = setTimeout(refresh, 5000); }
      }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [mediaId, active]);
  const request = async (method: "POST" | "DELETE", retryOnly = false, precision = false, estimateOnly = false) => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/media/${mediaId}/lyrics-sync`, { method, ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lyrics: lyrics.text, retryOnly, precision, fillEstimates, estimateOnly }) } : {}) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "음성 분석 요청을 처리하지 못했습니다.");
      setInfo(data);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  };
  const applied = Boolean(info?.result && info.result.lyrics.trim() === lyrics.text);
  const stale = Boolean(info?.result && info.sourceLyrics !== lyrics.text && !applied);
  return <section className="lyrics-auto-sync" aria-label="영상 노래로 가사 자동 싱크">
    <h3>영상의 노래로 자동 싱크</h3>
    <p className="field-hint">이 PC에서 영상의 노래를 분석해 등록된 가사에 시간을 붙입니다. 영상과 가사는 외부로 전송하지 않습니다. 느린 노래·누락·시간 충돌에는 원문 기준 정밀 싱크를 사용하세요.</p>
    <div className="lyrics-panel-actions"><button type="button" className="btn btn-primary btn-sm" disabled={busy || active || !info?.precisionAvailable || !lyrics.text} onClick={() => request("POST", false, true)}>{active && info?.precision ? "가사 정밀 정렬 중..." : "원문 기준 정밀 싱크"}</button>
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy || active || !info?.available || !lyrics.text} onClick={() => request("POST")}>{active && !info?.precision ? "노래 분석 중..." : "노래 분석 · 자동 싱크 만들기"}</button>
      {Boolean(info?.result?.unmatchedLines.length || info?.result?.estimatedLines?.length) && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || active || stale || !(info?.precisionAvailable || info?.available)} onClick={() => request("POST", true, Boolean(info?.precisionAvailable))}>{info?.precisionAvailable ? "미감지·추정 가사 정밀 재분석" : "미감지 가사만 다시 분석"}</button>}
      {Boolean(info?.result?.unmatchedLines.length) && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || active || stale} onClick={() => request("POST", false, false, true)}>누락 가사 추정 시간 채우기</button>}
      {active && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => request("DELETE")}>분석 취소</button>}
      {!active && info?.result && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || stale || applied} onClick={() => onApply(info.result!.lyrics)}>분석 결과 미리보기</button>}
    </div>
    <label className="lyrics-estimate-option"><input type="checkbox" checked={fillEstimates} disabled={busy || active} onChange={event => setFillEstimates(event.target.checked)} />미감지 가사에 추정 시간 자동 배정</label>
    <p className="field-hint">추정 시간은 앞뒤 가사의 시간과 문장 길이를 기준으로 배분합니다. 실제 발음 시각과 다를 수 있으며 ‘추정’으로 표시합니다.</p>
    {active && <progress aria-label="노래 분석 진행률" max={1} value={info.progress} />}
    {info?.notice && <p className="field-hint" role="status">{info.notice}</p>}
    {info?.result?.referenceFit && <p className="field-hint">등록된 시간 가사를 영상에서 찾은 음성 기준점 {info.result.referenceFit.anchorCount}개에 맞춰 보정했습니다. 앞뒤가 잘린 가사는 표시하지 않고 원문에 보존합니다.</p>}
    <p className="field-hint">정밀 싱크는 원문을 음성에 직접 맞추며, 누락된 가사와 주변의 잘못된 시간도 함께 보정합니다. 기존 시간이 달라질 수 있으므로 미리보기로 확인한 뒤 저장하세요.</p>
    {info && !info.precisionAvailable && <p className="field-hint">정밀 싱크 분석기 설치가 필요합니다. 서버에서 npm run setup:lyrics-align을 실행해 주세요.</p>}
    {info?.precisionAvailable && <p className="field-hint">반복 후렴과 한영 혼합 가사는 앞뒤 가사·발음 후보를 함께 대조합니다. {info.vocalAvailable ? "누락이 많으면 반주를 분리한 보컬도 자동으로 비교합니다. 이 과정은 시간이 더 걸릴 수 있습니다." : "반주 분리 분석까지 사용하려면 서버에서 npm run setup:lyrics-align을 다시 실행해 주세요."}</p>}
    {Boolean(info?.result?.unmatchedLines.length) && <p className="field-hint">미감지 가사 재분석은 이미 맞춘 시간을 유지하고 누락된 구간에 앞뒤 가사를 포함해 대조합니다. 추가 결과를 확인한 뒤 저장하세요.</p>}
    {info && !info.available && <p className="field-hint">로컬 음성 분석기 연결이 필요합니다. 서버의 WHISPER_DIR와 FFmpeg 설정을 확인해 주세요.</p>}
    {stale && <p className="field-hint">분석 후 가사가 변경되었습니다. 현재 가사로 다시 분석해 주세요.</p>}
    {info?.result?.unmatchedLines.length ? <details><summary>대조되지 않아 표시하지 않는 가사 {info.result.unmatchedLines.length}줄</summary><p className="lyrics-plain">{info.result.unmatchedLines.join("\n")}</p></details> : null}
    {info?.result?.estimatedLines?.length ? <details><summary>추정 시간을 배정한 가사 {info.result.estimatedLines.length}줄 · 음성 확인 {info.result.matchedLines}줄</summary><p className="lyrics-plain">{info.result.estimatedLines.join("\n")}</p></details> : null}
    {info?.result?.omittedLines?.length ? <details><summary>영상 밖이라 제외한 가사 {info.result.omittedLines.length}줄</summary><p className="lyrics-plain">{info.result.omittedLines.join("\n")}</p></details> : null}
    {error && <p className="text-danger" role="alert">{error}</p>}
  </section>;
}
