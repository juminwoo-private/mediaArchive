"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import LoginLink from "@/components/LoginLink";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import Icon from "@/components/Icon";
import DownloadList from "@/components/DownloadList";
import PersonOptions from "@/components/PersonOptions";
import TagSuggestions from "@/components/TagSuggestions";
import { QUALITY_OPTIONS, parseTagInput, parseUrlList } from "@/lib/media-form";
import { getYouTubeVideoId } from "@/lib/media-url";
import { toLocalDateString } from "@/lib/local-date";
import { formatDuration } from "@/lib/format-media";
import { getFriendlyErrorMessage } from "@/lib/download-errors";
import { useTaxonomy } from "@/lib/use-taxonomy";
import { refreshDownloads, useDownloads } from "@/lib/use-downloads";

function getHostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

interface Preview {
  thumbnailUrl?: string;
  title?: string;
  durationSec?: number | null;
  /** 이미 라이브러리에 있는 같은 영상 */
  duplicate?: { id: string; title: string } | null;
  /** 이미 대기·진행 중인 다운로드 작업 */
  activeJob?: { id: string; status: string; title?: string | null } | null;
}

type AddMode = "single" | "multi";
type SaveMode = "link" | "download";

interface BatchResult {
  added: number;
  /** 이미 저장됐거나 대기 중이라 건너뛴 링크 */
  skipped: { url: string; reason: string }[];
  failed: { url: string; reason: string }[];
}

export default function AddMedia() {
  const session = useSession();
  const toast = useToast();
  const { persons, tagNames } = useTaxonomy({ withImages: true });
  const { jobs, storage } = useDownloads(Boolean(session));
  const [mode, setMode] = useState<AddMode>("single");
  const [saveMode, setSaveMode] = useState<SaveMode>("link");
  const [lastSavedLink, setLastSavedLink] = useState<{ id: string; title: string } | null>(null);
  const [url, setUrl] = useState("");
  const [urlsText, setUrlsText] = useState("");
  const [batchResult, setBatchResult] = useState<BatchResult | null>(null);
  const [personName, setPersonName] = useState("");
  const [tags, setTags] = useState("");
  const [memo, setMemo] = useState("");
  const [quality, setQuality] = useState("best");
  const [subtitles, setSubtitles] = useState(false);
  const [recordedAt, setRecordedAt] = useState(() => toLocalDateString());

  const [previewResult, setPreview] = useState<{ key: string; data: Preview } | null>(null);
  const preview = previewResult?.key === `${saveMode}:${url.trim()}` ? previewResult.data : null;
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewStatus, setPreviewStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const previewAbortRef = useRef<AbortController | null>(null);
  const lastAutoPreviewRef = useRef("");

  const activeJobs = jobs.filter(j => j.status === "QUEUED" || j.status === "RUNNING");
  const trimmedUrl = url.trim();
  const inputVideoId = trimmedUrl ? getYouTubeVideoId(trimmedUrl) : null;
  const matchedActiveJob = preview?.activeJob ?? (trimmedUrl
    ? activeJobs.find(job => job.url === trimmedUrl || (inputVideoId !== null && getYouTubeVideoId(job.url) === inputVideoId)) ?? null
    : null);

  const resetPreview = () => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setLoadingPreview(false);
    setPreviewStatus("");
    lastAutoPreviewRef.current = "";
    setPreview(null);
    setError("");
  };

  const handleUrlChange = (value: string) => {
    if (value.trim() !== url.trim()) resetPreview();
    setUrl(value);
  };

  const changeSaveMode = (next: SaveMode) => {
    if (next === saveMode) return;
    resetPreview();
    setSaveMode(next);
    setLastSavedLink(null);
  };

  const handlePreview = useCallback(async (targetUrl?: string) => {
    const rawUrl = (typeof targetUrl === "string" ? targetUrl : url).trim();
    if (!rawUrl) return;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const key = `${saveMode}:${rawUrl}`;
    lastAutoPreviewRef.current = key;
    setLoadingPreview(true);
    setPreviewStatus(saveMode === "link" ? "링크 메타데이터 불러오는 중..." : "영상 정보 요청 중...");
    setError("");

    const isMissav = rawUrl.includes("missav");
    const timer1 = setTimeout(() => {
      if (controller.signal.aborted) return;
      setPreviewStatus(
        saveMode === "link"
          ? "페이지 제목·썸네일 확인 중..."
          : isMissav
            ? "영상 분석 및 보안 확인 중 (약 10~15초 소요)..."
            : "영상 메타데이터 분석 중..."
      );
    }, 2000);

    const timer2 = setTimeout(() => {
      if (controller.signal.aborted) return;
      setPreviewStatus("영상 스트림 및 썸네일 정보 수신 중...");
    }, 8000);

    try {
      const res = await fetch("/api/media/metadata", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true"
        },
        body: JSON.stringify({ url: rawUrl, saveMode }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted || previewAbortRef.current !== controller) return;
      if (res.ok) {
        setPreview({ key, data });
      } else {
        setError(getFriendlyErrorMessage(data.error || "Failed to fetch metadata"));
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || previewAbortRef.current !== controller) return;
      setError(getFriendlyErrorMessage((err as Error).message));
    } finally {
      clearTimeout(timer1);
      clearTimeout(timer2);
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
        setLoadingPreview(false);
        setPreviewStatus("");
      }
    }
  }, [url, saveMode]);

  // 유효한 URL을 붙여넣거나 입력하면 잠시 뒤 자동으로 미리보기·중복 검사를 실행한다
  useEffect(() => {
    if (mode !== "single" || submitting) return;
    const trimmed = url.trim();
    const previewKey = `${saveMode}:${trimmed}`;
    if (!trimmed || previewKey === lastAutoPreviewRef.current) return;
    let validHttp = false;
    try {
      const parsed = new URL(trimmed);
      validHttp = (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.includes(".");
    } catch {
      validHttp = false;
    }
    if (!validHttp) return;
    const timer = window.setTimeout(() => {
      void handlePreview(trimmed);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [mode, url, saveMode, submitting, handlePreview]);

  useEffect(() => () => {
    previewAbortRef.current?.abort();
  }, []);

  // 등록·대기열 추가 요청 (한 개·여러 개 공용). 저장 옵션은 모든 링크에 같이 적용된다
  const queueRequest = (
    link: string,
    extra: { title?: string; thumbnailUrl?: string; durationSec?: number | null } = {},
  ) =>
    fetch("/api/media", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true"
      },
      body: JSON.stringify({
        url: link,
        saveMode,
        personName,
        tagsString: tags,
        memo,
        quality,
        subtitles: saveMode === "download" ? subtitles : false,
        recordedAt: recordedAt || null,
        ...extra,
      })
    });

  // 저장 후 바로 다음 링크를 입력할 수 있게 한다 (인물·태그·저장 방식은 연달아 추가하기 편하도록 유지)
  const handleDownload = async () => {
    if (!url) return;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setLoadingPreview(false);
    setPreviewStatus("");
    setSubmitting(true);
    setError("");
    setLastSavedLink(null);
    try {
      const res = await queueRequest(url, {
        title: preview?.title,
        thumbnailUrl: preview?.thumbnailUrl,
        durationSec: saveMode === "link" ? (preview?.durationSec ?? undefined) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(getFriendlyErrorMessage(data.error || `오류가 발생했습니다. (${res.status})`));
        return;
      }
      lastAutoPreviewRef.current = "";
      if (saveMode === "link" && data.media?.id) {
        toast("링크를 보관함에 바로 등록했습니다.", "success");
        setLastSavedLink({ id: data.media.id, title: data.media.title || "등록된 영상" });
        setUrl("");
        setPreview(null);
        setMemo("");
        setRecordedAt(toLocalDateString());
        return;
      }
      toast("다운로드 대기열에 추가했습니다. 창을 닫아도 계속 받습니다.", "success");
      setUrl("");
      setPreview(null);
      setMemo("");
      setRecordedAt(toLocalDateString());
      await refreshDownloads();
    } catch (err: unknown) {
      setError(getFriendlyErrorMessage((err as Error).message || "알 수 없는 오류가 발생했습니다."));
    } finally {
      setSubmitting(false);
    }
  };

  // 여러 개 모드: 입력 순서대로 하나씩 등록/대기열에 넣는다 (중복 검사는 한 개 추가와 같은 API)
  const handleBatch = async (urls: string[]) => {
    if (urls.length === 0) return;
    setSubmitting(true);
    setError("");
    setBatchResult(null);
    setLastSavedLink(null);
    const result: BatchResult = { added: 0, skipped: [], failed: [] };
    for (const link of urls) {
      try {
        const res = await queueRequest(link);
        if (res.ok) {
          result.added++;
          continue;
        }
        const data = await res.json().catch(() => ({}));
        const reason = getFriendlyErrorMessage(data.error || `오류가 발생했습니다. (${res.status})`);
        (res.status === 409 ? result.skipped : result.failed).push({ url: link, reason });
      } catch (err: unknown) {
        result.failed.push({ url: link, reason: getFriendlyErrorMessage((err as Error).message || "알 수 없는 오류가 발생했습니다.") });
      }
    }
    setBatchResult(result);
    // 실패한 링크만 입력칸에 남겨 바로 다시 시도할 수 있게 한다
    setUrlsText(result.failed.map(f => f.url).join("\n"));
    if (result.added > 0) {
      if (saveMode === "link") {
        toast(`${result.added}개 링크를 보관함에 바로 저장했습니다.`, "success");
      } else {
        toast(`${result.added}개를 다운로드 대기열에 추가했습니다.`, "success");
        await refreshDownloads();
      }
      setMemo("");
    }
    setSubmitting(false);
  };

  const changeMode = (next: AddMode) => {
    if (next === mode) return;
    resetPreview();
    setMode(next);
    setError("");
    setBatchResult(null);
  };

  if (session === undefined) {
    return (
      <div className="page-narrow" aria-busy="true" aria-label="불러오는 중">
        <div className="skeleton" style={{ width: 180, height: 34, marginBottom: 12 }} />
        <div className="skeleton" style={{ width: 320, height: 16, marginBottom: 28 }} />
        <div className="stack">
          <div className="skeleton" style={{ height: 170, borderRadius: 16 }} />
          <div className="skeleton" style={{ height: 420, borderRadius: 16 }} />
        </div>
      </div>
    );
  }

  if (session === null) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">
          <Icon name="lock" size={28} />
        </div>
        <h1 className="empty-state-title">로그인이 필요합니다</h1>
        <p className="empty-state-desc">영상을 저장하려면 먼저 로그인해 주세요.</p>
        <div className="empty-state-actions">
          <LoginLink className="btn btn-primary">
            <Icon name="logIn" size={16} />
            로그인
          </LoginLink>
          <Link href="/register" className="btn btn-secondary">회원가입</Link>
        </div>
      </div>
    );
  }

  const tagList = parseTagInput(tags);
  const host = getHostLabel(url);
  const previewDuration = formatDuration(preview?.durationSec);
  const batch = parseUrlList(urlsText);
  const batchNotes = batchResult ? [...batchResult.skipped, ...batchResult.failed] : [];

  return (
    <div className="page-narrow">
      <div className="page-header">
        <div>
          <h1 className="page-title">새 영상 저장</h1>
          <p className="page-subtitle">동영상 링크를 붙여넣고 정보를 확인한 뒤 라이브러리에 저장하세요.</p>
        </div>
      </div>

      <div className="stack">
        {error && (
          <div className="alert alert-error" role="alert">
            <Icon name="alertCircle" size={18} />
            <div className="alert-body">{error}</div>
          </div>
        )}

        {lastSavedLink && (
          <div className="alert alert-success add-saved-banner" role="status">
            <Icon name="checkCircle" size={18} />
            <div className="alert-body">
              <strong>{lastSavedLink.title}</strong> 링크를 보관함에 등록했습니다.
            </div>
            <Link href={`/play/${lastSavedLink.id}`} className="btn btn-primary btn-sm">
              <Icon name="play" size={14} />
              바로 재생하기
            </Link>
          </div>
        )}

        {/* 진행 중인 다운로드 — 여러 개를 연달아 추가해도 진행 상황을 바로 볼 수 있게 */}
        {activeJobs.length > 0 && (
          <section className="card" aria-labelledby="add-queue-title">
            <div className="card-header">
              <div>
                <h2 className="card-title" id="add-queue-title">
                  <Icon name="download" size={18} />
                  진행 중인 다운로드
                  <span className="count-pill">{activeJobs.length}</span>
                </h2>
                <p className="card-desc">창을 닫아도 서버에서 계속 받습니다.</p>
              </div>
              <Link href="/downloads" className="btn btn-ghost btn-sm">전체 보기</Link>
            </div>
            <div className="card-body">
              <DownloadList jobs={activeJobs} compact />
            </div>
          </section>
        )}

        {/* 1단계: 링크 입력 + 미리보기 (여러 개 모드는 한 줄에 하나씩) */}
        <section className="card" aria-labelledby="add-step-link">
          <div className="card-header">
            <div>
              <h2 className="card-title" id="add-step-link">
                <span className="card-step">1</span>
                영상 링크
              </h2>
              <p className="card-desc">
                {mode === "single"
                  ? "지원 사이트: YouTube 등 · Enter 키로 바로 미리보기"
                  : "한 줄에 링크 하나씩 · 이미 저장됐거나 대기 중인 링크는 건너뜁니다"}
              </p>
            </div>
            <div className="filter-chips" role="group" aria-label="추가 방식">
              <button type="button" className="chip" aria-pressed={mode === "single"} onClick={() => changeMode("single")} disabled={submitting}>한 개</button>
              <button type="button" className="chip" aria-pressed={mode === "multi"} onClick={() => changeMode("multi")} disabled={submitting}>여러 개</button>
            </div>
          </div>
          <div className="card-body">
            <div className="field">
              <span className="field-label" id="add-savemode-label">저장 방식</span>
              <div className="quality-options save-mode-options" role="radiogroup" aria-labelledby="add-savemode-label">
                <div className="quality-option">
                  <input
                    type="radio"
                    id="add-savemode-link"
                    name="saveMode"
                    value="link"
                    checked={saveMode === "link"}
                    onChange={() => changeSaveMode("link")}
                    disabled={submitting}
                  />
                  <label htmlFor="add-savemode-link">
                    <strong><Icon name="link" size={15} /> 링크만 등록 (빠름 · 용량 0)</strong>
                    <span>YouTube·링크로 바로 재생 · 나중에 소장 다운로드 가능</span>
                  </label>
                </div>
                <div className="quality-option">
                  <input
                    type="radio"
                    id="add-savemode-download"
                    name="saveMode"
                    value="download"
                    checked={saveMode === "download"}
                    onChange={() => changeSaveMode("download")}
                    disabled={submitting}
                  />
                  <label htmlFor="add-savemode-download">
                    <strong><Icon name="download" size={15} /> 파일 다운로드 (소장용)</strong>
                    <span>{storage ? (storage.network ? "NAS에 보관" : "서버 PC에 보관") : "설정된 저장소에 보관"} · 4컷·착장·자동자막{storage && !storage.network ? " · 오프라인 지원" : ""}</span>
                  </label>
                </div>
              </div>
            </div>

            {mode === "multi" ? (
              <div className="field">
                <label className="sr-only" htmlFor="add-urls">동영상 링크 목록</label>
                <textarea
                  id="add-urls"
                  className="input-field add-url-list"
                  rows={6}
                  placeholder={"https://youtu.be/...\nhttps://www.youtube.com/watch?v=..."}
                  value={urlsText}
                  onChange={e => { setUrlsText(e.target.value); setBatchResult(null); }}
                  disabled={submitting}
                  autoFocus
                />
                <p className="field-hint">
                  링크 {batch.urls.length}개{batch.invalid > 0 && ` · 링크가 아닌 줄 ${batch.invalid}개는 건너뜁니다`}
                </p>
                {batchResult && (
                  <div className={`alert ${batchResult.failed.length > 0 ? "alert-warning" : "alert-success"}`} role="status">
                    <Icon name={batchResult.failed.length > 0 ? "alertTriangle" : "checkCircle"} size={18} />
                    <div className="alert-body">
                      <strong>{batchResult.added}개 추가</strong>
                      {batchResult.skipped.length > 0 && ` · ${batchResult.skipped.length}개는 이미 있음`}
                      {batchResult.failed.length > 0 && ` · ${batchResult.failed.length}개 실패 (입력칸에 남겨 두었습니다)`}
                      {batchNotes.length > 0 && (
                        <ul className="batch-result-list">
                          {batchNotes.map(item => (
                            <li key={item.url}><span className="batch-result-url">{item.url}</span> {item.reason}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <form className="url-row" onSubmit={e => { e.preventDefault(); handlePreview(); }}>
                  <div className="input-group has-action">
                    <Icon name="link" size={17} className="input-icon" />
                    <input
                      type="url"
                      className="input-field"
                      placeholder="동영상 URL 붙여넣기 (YouTube 등)..."
                      aria-label="동영상 URL"
                      value={url}
                      onChange={e => handleUrlChange(e.target.value)}
                      disabled={submitting}
                      autoFocus
                    />
                    {url && !submitting && (
                      <span className="input-action">
                        <button type="button" className="icon-btn icon-btn-sm" onClick={() => handleUrlChange("")} aria-label="URL 지우기">
                          <Icon name="x" size={16} />
                        </button>
                      </span>
                    )}
                  </div>
                  <button type="submit" className="btn btn-secondary" disabled={loadingPreview || !url || submitting}>
                    {loadingPreview ? (
                      <>
                        <span className="spinner" />
                        불러오는 중...
                      </>
                    ) : (
                      <>
                        <Icon name="eye" size={17} />
                        미리보기
                      </>
                    )}
                  </button>
                </form>

                {loadingPreview && (
                  <div className="preview-box" aria-live="polite">
                    <div className="preview-thumb skeleton" />
                    <div className="preview-info" style={{ flex: 1 }}>
                      <p className="preview-status">
                        <span className="spinner" />
                        {previewStatus}
                      </p>
                      <div className="skeleton skeleton-text" style={{ width: "80%" }} />
                      <div className="skeleton skeleton-text" style={{ width: "50%" }} />
                    </div>
                  </div>
                )}

                {preview && !loadingPreview && (
                  <div className="preview-box">
                    <div className="preview-thumb">
                      {preview.thumbnailUrl ? (
                        <Image src={preview.thumbnailUrl} alt="" fill unoptimized />
                      ) : (
                        <span className="thumb-placeholder">
                          <Icon name="film" size={28} strokeWidth={1.5} />
                        </span>
                      )}
                      {previewDuration && <span className="media-card-duration">{previewDuration}</span>}
                    </div>
                    <div className="preview-info">
                      <span className="preview-host">
                        <Icon name="checkCircle" size={14} />
                        {host || "링크 확인됨"}
                      </span>
                      <h3 className="preview-title">{preview.title}</h3>
                    </div>
                  </div>
                )}

                {preview?.duplicate && !loadingPreview && (
                  <div className="alert alert-warning" role="status">
                    <Icon name="alertTriangle" size={18} />
                    <div className="alert-body">
                      이미 저장된 영상입니다.{" "}
                      <Link href={`/play/${preview.duplicate.id}`} className="text-link">{preview.duplicate.title}</Link>
                    </div>
                  </div>
                )}

                {matchedActiveJob && !preview?.duplicate && !loadingPreview && (
                  <div className="alert alert-warning" role="status">
                    <Icon name="clock" size={18} />
                    <div className="alert-body">
                      이미 다운로드 {matchedActiveJob.status === "QUEUED" ? "대기" : "진행"} 중인 영상입니다.{" "}
                      <Link href="/downloads" className="text-link">다운로드 목록 보기</Link>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* 2단계: 저장 옵션 */}
        <section className="card" aria-labelledby="add-step-options">
          <div className="card-header">
            <div>
              <h2 className="card-title" id="add-step-options">
                <span className="card-step">2</span>
                저장 옵션
              </h2>
              <p className="card-desc">인물과 태그를 지정하면 라이브러리에서 쉽게 찾을 수 있습니다.</p>
            </div>
          </div>
          <fieldset className="card-body" disabled={submitting}>
            {saveMode === "download" && (
              <div className="field">
                <span className="field-label" id="add-quality-label">화질</span>
                <div className="quality-options" role="radiogroup" aria-labelledby="add-quality-label">
                  {QUALITY_OPTIONS.map(option => (
                    <div key={option.value} className="quality-option">
                      <input
                        type="radio"
                        id={`add-quality-${option.value}`}
                        name="quality"
                        value={option.value}
                        checked={quality === option.value}
                        onChange={() => setQuality(option.value)}
                      />
                      <label htmlFor={`add-quality-${option.value}`}>
                        <strong>{option.label}</strong>
                        <span>{option.description}</span>
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {saveMode === "download" && quality !== "audio" && (
              <label className="check-field">
                <input type="checkbox" checked={subtitles} onChange={e => setSubtitles(e.target.checked)} />
                <span>
                  <strong><Icon name="captions" size={15} /> 자막 함께 받기</strong>
                  <span className="field-hint">한국어·영어 자막(자동 생성 포함)이 있으면 함께 저장합니다.</span>
                </span>
              </label>
            )}

            <div className="form-grid-2">
              <div className="field">
                <label className="field-label" htmlFor="add-person">
                  인물 <span className="field-optional">선택</span>
                </label>
                <div className="input-group">
                  <Icon name="user" size={17} className="input-icon" />
                  <PersonOptions
                    id="add-person"
                    type="text"
                    placeholder="예: 아이유, 손흥민..."
                    value={personName}
                    onChange={setPersonName}
                    persons={persons}
                  />
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="add-date">촬영 / 공개 날짜</label>
                <input
                  id="add-date"
                  type="date"
                  className="input-field"
                  value={recordedAt}
                  onChange={e => setRecordedAt(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="add-tags">
                태그 <span className="field-optional">쉼표로 구분</span>
              </label>
              <div className="input-group">
                <Icon name="tag" size={17} className="input-icon" />
                <input
                  id="add-tags"
                  type="text"
                  className="input-field"
                  placeholder="예: 가수, 라이브, 인터뷰..."
                  value={tags}
                  onChange={e => setTags(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <TagSuggestions value={tags} onChange={setTags} tags={tagNames} />
              {tagList.length > 0 && (
                <div className="tag-list" aria-label="입력한 태그">
                  {tagList.map(t => <span key={t} className="badge">#{t}</span>)}
                </div>
              )}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="add-memo">
                메모 <span className="field-optional">선택</span>
              </label>
              <textarea
                id="add-memo"
                className="input-field"
                placeholder="메모를 입력하세요..."
                value={memo}
                onChange={e => setMemo(e.target.value)}
              />
            </div>
          </fieldset>
        </section>

        {/* 저장 버튼 — 긴 폼에서도 항상 보이도록 하단 고정 */}
        <div className="action-bar">
          {mode === "multi" ? (
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={() => handleBatch(batch.urls)}
              disabled={submitting || batch.urls.length === 0}
            >
              {submitting ? (
                <>
                  <span className="spinner" />
                  {saveMode === "link" ? "링크를 등록하는 중..." : "대기열에 추가하는 중..."}
                </>
              ) : (
                <>
                  <Icon name={saveMode === "link" ? "link" : "download"} size={19} />
                  {saveMode === "link"
                    ? (batch.urls.length > 0 ? `${batch.urls.length}개 링크 등록` : "링크 등록")
                    : (batch.urls.length > 0 ? `${batch.urls.length}개 모두 다운로드` : "다운로드 & 저장")}
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={handleDownload}
              disabled={submitting || !url || Boolean(preview?.duplicate) || Boolean(matchedActiveJob)}
            >
            {submitting ? (
              <>
                <span className="spinner" />
                {saveMode === "link" ? "링크를 등록하는 중..." : "대기열에 추가하는 중..."}
              </>
            ) : (
              <>
                <Icon name={saveMode === "link" ? "link" : "download"} size={19} />
                {saveMode === "link" ? "링크 바로 등록" : "다운로드 시작"}
              </>
            )}
          </button>
          )}
        </div>
      </div>
    </div>
  );
}
