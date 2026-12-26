"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import Icon from "@/components/Icon";
import PersonOptions from "@/components/PersonOptions";
import DiscoveryConnection, { type DiscoveryConnectionStatus } from "@/components/DiscoveryConnection";
import { useToast } from "@/components/Toast";
import { useTaxonomy } from "@/lib/use-taxonomy";
import { refreshDownloads, useDownloads } from "@/lib/use-downloads";
import { formatDuration } from "@/lib/format-media";
import { getYouTubeVideoId } from "@/lib/media-url";
import { QUALITY_OPTIONS } from "@/lib/media-form";
import { discoveryMarkdown, periodLabel, type DiscoveryPeriod, type DiscoveryResult, type DiscoveryVideo, type VideoSummary } from "@/lib/discovery-shared";

// 검색 한 번에 Gemini 하루 한도를 다 쓰지 않도록 위에서 몇 개만 자동 요약하고, 나머지는 버튼으로 요약한다
const AUTO_SUMMARY_COUNT = 3;

async function post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = await response.json().catch(() => null);
  if (url.startsWith("/api/discover")) window.dispatchEvent(new Event("discovery-quota-changed"));
  if (!response.ok || !data) {
    throw new Error(data?.error ?? `요청을 처리하지 못했습니다 (${response.status}).`);
  }
  return data as T;
}

export default function VideoDiscovery({ connection, initialPerson = "", initialKeywords = "", initialPeriod = "30" }: {
  connection: DiscoveryConnectionStatus; initialPerson?: string; initialKeywords?: string; initialPeriod?: DiscoveryPeriod;
}) {
  const { persons } = useTaxonomy({ withImages: true });
  const { jobs } = useDownloads();
  const toast = useToast();
  const [person, setPerson] = useState(initialPerson);
  const [keywords, setKeywords] = useState(initialKeywords);
  const [period, setPeriod] = useState<DiscoveryPeriod>(initialPeriod);
  const [quality, setQuality] = useState("best");
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [summarizing, setSummarizing] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);

  useEffect(() => () => { controller.current?.abort(); }, []);

  const summarize = async (found: DiscoveryResult, video: DiscoveryVideo, version: number, signal: AbortSignal) => {
    if (signal.aborted || version !== generation.current) return;
    setSummarizing(prev => new Set(prev).add(video.id));
    let summary: VideoSummary;
    try {
      const data = await post<{ summary: VideoSummary }>("/api/discover/summary", { searchId: found.searchId, videoId: video.id }, signal);
      summary = data.summary;
    } catch (err) {
      summary = { ...video.summary, notice: err instanceof Error ? err.message : "요약을 생성하지 못했습니다." };
    }
    if (signal.aborted || version !== generation.current) return;
    setResult(prev => prev?.searchId === found.searchId ? { ...prev, items: prev.items.map(item => item.id === video.id ? { ...item, summary } : item) } : prev);
    setSummarizing(prev => { const next = new Set(prev); next.delete(video.id); return next; });
  };

  const search = async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const version = ++generation.current;
    setSearching(true);
    setError("");
    setResult(null);
    setSummarizing(new Set());
    try {
      const found = await post<DiscoveryResult>("/api/discover", { person, keywords, period }, current.signal);
      if (version !== generation.current || current.signal.aborted) return;
      setResult(found);
      setSearching(false);
      if (found.aiEnabled) {
        // 위에서 AUTO_SUMMARY_COUNT개만 최대 두 개씩 요약해 결과부터 보여주고 호출 폭주를 피한다.
        const auto = found.items.slice(0, AUTO_SUMMARY_COUNT);
        let next = 0;
        const worker = async () => {
          while (next < auto.length && !current.signal.aborted) {
            const video = auto[next++];
            await summarize(found, video, version, current.signal);
          }
        };
        await Promise.all([worker(), worker()]);
      }
    } catch (err) {
      if (!current.signal.aborted && version === generation.current) setError(err instanceof Error ? err.message : "검색에 실패했습니다.");
    } finally {
      if (version === generation.current) setSearching(false);
    }
  };

  const addDownload = async (video: DiscoveryVideo) => {
    setAdding(prev => new Set(prev).add(video.id));
    try {
      await post("/api/media", { url: video.url, personName: result?.query.person, quality, title: video.title,
        thumbnailUrl: video.thumbnailUrl, memo: `${video.summary.source === "ai-description" ? "설명 기반 요약" : "설명 원문 발췌"}: ${video.summary.text}` });
      toast("다운로드 대기열에 추가했습니다.", "success");
      await refreshDownloads();
    } catch (err) { toast(err instanceof Error ? err.message : "추가에 실패했습니다.", "error"); }
    finally { setAdding(prev => { const next = new Set(prev); next.delete(video.id); return next; }); }
  };

  const exportMarkdown = () => {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([discoveryMarkdown(result)], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${result.query.person.replace(/[\\/:*?"<>|]/g, "_")}-Top${result.items.length}-${result.searchedAt.slice(0, 10)}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyLinks = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.items.map((video, i) => `${i + 1}. ${video.title}\n${video.url}`).join("\n\n"));
      toast("영상 링크를 모두 복사했습니다.", "success");
    } catch { toast("링크를 복사하지 못했습니다. Markdown 저장을 이용해 주세요.", "error"); }
  };

  const activeIds = new Set(jobs.filter(job => job.status === "QUEUED" || job.status === "RUNNING").map(job => getYouTubeVideoId(job.url)));
  const doneMediaByVideoId = new Map(
    jobs
      .filter((job): job is typeof job & { mediaId: string } => job.status === "DONE" && Boolean(job.mediaId))
      .map(job => [getYouTubeVideoId(job.url), job.mediaId]),
  );
  return (
    <div className="discovery-page">
      <div className="page-header"><div>
        <h1 className="page-title">인물별 인기 영상 탐색</h1>
        <p className="page-subtitle">YouTube에서 관련 영상을 찾아 링크와 요약을 한곳에 모읍니다.</p>
      </div><span className="chip">검색 결과 기준 Top 10</span></div>
      <DiscoveryConnection initialStatus={connection} />
      <form className="card discovery-search" onSubmit={e => { e.preventDefault(); void search(); }}>
        <div className="card-body discovery-fields">
          <div className="field"><label className="field-label" htmlFor="discover-person">인물명</label>
            <PersonOptions id="discover-person" placeholder="예: 아이유" value={person} onChange={setPerson} persons={persons} maxLength={80} required disabled={searching} />
          </div>
          <div className="field"><label className="field-label" htmlFor="discover-keywords">보조 검색어 <span className="field-optional">선택</span></label>
            <input id="discover-keywords" className="input-field" placeholder="예: 라이브, 그룹명, 직업" value={keywords} onChange={e => setKeywords(e.target.value)} maxLength={120} disabled={searching} />
          </div>
          <div className="field"><label className="field-label" htmlFor="discover-period">업로드 기간</label>
            <select id="discover-period" className="input-field" value={period} onChange={e => setPeriod(e.target.value as DiscoveryPeriod)} disabled={searching}>
              <option value="30">최근 30일</option><option value="all">전체 기간</option>
            </select>
          </div>
        </div>
        <div className="card-footer discovery-search-footer">
          <p className="field-hint">해당 기간에 업로드된 영상의 누적 조회수 순입니다. 기간 내 조회수 증가량을 뜻하지 않습니다.</p>
          <div className="btn-group">
            {searching && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  generation.current++;
                  controller.current?.abort();
                  setSearching(false);
                }}
              >
                검색 취소
              </button>
            )}
            <button className="btn btn-primary" type="submit" disabled={searching || !person.trim() || !connection.youtubeConfigured}>
              {searching ? <span className="spinner" /> : <Icon name="search" size={16} />}{searching ? "검색 중..." : "Top 10 찾기"}
            </button>
          </div>
        </div>
      </form>
      {!connection.youtubeConfigured && <div className="alert alert-warning"><Icon name="info" size={18} /><div className="alert-body">YouTube 검색 키 설정이 필요합니다. 아래 연결 안내 또는 <Link href="/settings">설정 화면</Link>을 확인하세요.</div></div>}
      {error && <div className="alert alert-error" role="alert"><Icon name="alertCircle" size={18} /><div className="alert-body">{error}</div></div>}
      {searching && <p className="discovery-progress" role="status">관련 영상의 조회수와 상세 정보를 가져오고 있습니다.</p>}
      {result && <section aria-label="인기 영상 검색 결과">
        <div className="discovery-result-header"><div>
          <h2 className="card-title">{result.query.person} · Top {result.items.length}</h2>
          <p className="field-hint">{periodLabel(result.query.period)} · 후보 {result.candidateCount}개 · {new Date(result.searchedAt).toLocaleString("ko-KR")}</p>
        </div>
          {result.items.length > 0 && <div className="discovery-actions">
            <button className="btn btn-secondary btn-sm" type="button" onClick={copyLinks}><Icon name="link" size={15} />링크 전체 복사</button>
            <button className="btn btn-secondary btn-sm" type="button" onClick={exportMarkdown}><Icon name="file" size={15} />Markdown 저장</button>
          </div>}
        </div>
        <p className="discovery-disclaimer">검색으로 수집한 후보 중 제목·설명에 인물명이 포함된 영상입니다. 동명이인이나 관련 없는 영상이 섞일 수 있습니다. 요약은 제목·설명에 근거하며 실제 영상 내용·발언을 확인한 요약이 아닙니다.</p>
        {!result.aiEnabled && result.items.length > 0 && <p className="field-hint">AI 키가 설정되지 않아 영상 설명 원문을 표시합니다.</p>}
        <p className="discovery-progress" role="status">{summarizing.size > 0 ? "한국어 요약을 순차적으로 생성하고 있습니다. 현재 표시된 내용으로 내보낼 수 있습니다." : result.items.length > 0 ? `결과 준비가 끝났습니다.${result.aiEnabled && result.items.length > AUTO_SUMMARY_COUNT ? ` 한국어 요약은 위 ${AUTO_SUMMARY_COUNT}개만 자동으로 만들었습니다. 나머지는 영상의 "AI 요약"을 눌러 주세요.` : ""}` : "관련 영상을 찾지 못했습니다. 기간이나 보조 검색어를 변경해 보세요."}</p>
        {result.items.length > 0 && <div className="discovery-quality"><label htmlFor="discover-quality">저장 화질</label>
          <select id="discover-quality" className="input-field" value={quality} onChange={e => setQuality(e.target.value)}>{QUALITY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
        </div>}
        <ol className="discovery-results">
          {result.items.map((video, index) => {
            const savedId = video.savedMediaId ?? doneMediaByVideoId.get(video.id) ?? null;
            const queued = activeIds.has(video.id);
            const loadingSummary = summarizing.has(video.id);
            return <li key={video.id} className="discovery-video">
              <span className="discovery-rank" aria-label={`${index + 1}위`}>{String(index + 1).padStart(2, "0")}</span>
              <a className="discovery-thumbnail" href={video.url} target="_blank" rel="noopener noreferrer" aria-label={`${video.title} YouTube에서 열기`}>
                {video.thumbnailUrl ? <Image src={video.thumbnailUrl} alt="" fill sizes="(max-width: 600px) 100vw, 240px" unoptimized /> : <Icon name="film" size={32} />}
                {video.durationSec > 0 && <span className="discovery-duration">{formatDuration(video.durationSec)}</span>}
              </a>
              <div className="discovery-video-body">
                <h3><a href={video.url} target="_blank" rel="noopener noreferrer">{video.title}</a></h3>
                <div className="discovery-video-meta"><span>{video.channel}</span><span>{video.publishedAt.slice(0, 10)}</span><strong>YouTube 조회수 {video.externalViewCount.toLocaleString("ko-KR")}회</strong></div>
                <div className="discovery-summary"><span className="discovery-summary-label">{loadingSummary ? "한국어 요약 생성 중" : video.summary.source === "ai-description" ? "설명 기반 한국어 요약" : "설명 원문 발췌"}</span>
                  <p>{video.summary.text}</p>
                  {video.summary.notice && <p className="field-hint">{video.summary.notice}</p>}
                  {result.aiEnabled && video.summary.source !== "ai-description" && video.description.trim() && !loadingSummary && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (controller.current) void summarize(result, video, generation.current, controller.current.signal); }}>{video.summary.notice ? "요약 다시 시도" : "AI 요약"}</button>}
                </div>
                <div className="discovery-actions">
                  <a className="btn btn-ghost btn-sm" href={video.url} target="_blank" rel="noopener noreferrer"><Icon name="externalLink" size={15} />원본 영상</a>
                  {savedId ? <Link className="btn btn-secondary btn-sm" href={`/play/${savedId}`}><Icon name="checkCircle" size={15} />보관 중 · 재생</Link> :
                    <button type="button" className="btn btn-secondary btn-sm" disabled={queued || adding.has(video.id)} onClick={() => void addDownload(video)}>
                      <Icon name={queued ? "checkCircle" : "download"} size={15} />{queued ? "대기열에 추가됨" : adding.has(video.id) ? "추가 중..." : "보관함에 저장"}
                    </button>}
                </div>
              </div>
            </li>;
          })}
        </ol>
      </section>}
    </div>
  );
}
