"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useTrashUndo } from "@/lib/use-trash-undo";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import PersonOptions from "@/components/PersonOptions";
import RecordedDateField from "@/components/RecordedDateField";
import TagSuggestions from "@/components/TagSuggestions";
import { useTaxonomy } from "@/lib/use-taxonomy";
import { formatFileSize } from "@/lib/format-file-size";
import { refreshDownloads, useDownloads } from "@/lib/use-downloads";
import type { DownloadStage } from "@/lib/downloader";
import { getThumbnailSrc } from "@/lib/media-url";
import { QUALITY_OPTIONS, parseTagInput } from "@/lib/media-form";
import LyricsEditor from "@/components/LyricsEditor";
import ConvertToLinkButton from "@/components/ConvertToLinkButton";
import { recordedDateError } from "@/lib/local-date";
import { validateLyricsInput } from "@/lib/lyrics";
import { getLinkConversionPlayback } from "@/lib/external-media";
import { useReturnFocus } from "@/lib/popup-focus";

interface MediaItem {
  id: string;
  title: string;
  sourceUrl?: string | null;
  filePath?: string | null;
  thumbnailPath?: string;
  person?: { name: string } | null;
  tags?: { tag: { name: string } }[];
  memo?: string;
  lyrics?: string | null;
  lyricsOffsetMs?: number;
  recordedAt?: string | Date;
}

export default function EditMediaForm({ media, isAdmin = false }: { media: MediaItem; isAdmin?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const toastTrash = useTrashUndo();
  const { persons, tagNames } = useTaxonomy({ withImages: true });
  const id = media.id;

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [error, setError] = useState("");

  const [title, setTitle] = useState(media.title || "");
  const [sourceUrl, setSourceUrl] = useState(media.sourceUrl || "");
  const [filePath, setFilePath] = useState(media.filePath || "");
  const [thumbnailPath, setThumbnailPath] = useState(media.thumbnailPath || "");
  const [thumbFailed, setThumbFailed] = useState(false);
  const [personName, setPersonName] = useState(media.person?.name || "");
  const [tags, setTags] = useState(media.tags?.map((t: { tag: { name: string } }) => t.tag.name).join(", ") || "");
  const [memo, setMemo] = useState(media.memo || "");
  const [lyrics, setLyrics] = useState(media.lyrics || "");
  const [lyricsOffsetMs, setLyricsOffsetMs] = useState(media.lyricsOffsetMs ?? 0);

  let initialRecordedAt = "";
  if (media.recordedAt) {
    initialRecordedAt = new Date(media.recordedAt).toISOString().split("T")[0];
  }
  const [recordedAt, setRecordedAt] = useState(initialRecordedAt);

  const [showFileBrowser, setShowFileBrowser] = useState(false);
  // 파일 선택 창을 닫으면 "찾아보기" 버튼으로 키보드 포커스를 돌려준다
  useReturnFocus(showFileBrowser);
  const [browseTarget, setBrowseTarget] = useState<"video" | "thumbnail">("video");
  const [fsItems, setFsItems] = useState<{name: string, isDir: boolean, path: string}[]>([]);
  const [currentPath, setCurrentPath] = useState("");
  const [parentPath, setParentPath] = useState("");
  const [fsError, setFsError] = useState("");
  const [fsLoading, setFsLoading] = useState(false);

  const { jobs } = useDownloads(Boolean(id && sourceUrl), false, "full");
  const activeJob = id ? jobs.find(j => (j.status === "QUEUED" || j.status === "RUNNING") && j.mediaId === id) : undefined;
  const [redownloading, setRedownloading] = useState(false);
  const [redownloadCanceling, setRedownloadCanceling] = useState(false);
  const [redownloadProgress, setRedownloadProgress] = useState(0);
  const [redownloadQueued, setRedownloadQueued] = useState(false);
  const [redownloadStage, setRedownloadStage] = useState<DownloadStage | null>(null);
  const [redownloadTotalBytes, setRedownloadTotalBytes] = useState<number | null>(null);
  const [redownloadSizeEstimated, setRedownloadSizeEstimated] = useState(false);
  const [redownloadQuality, setRedownloadQuality] = useState("best");
  const [redownloadError, setRedownloadError] = useState("");
  const redownloadAbortRef = useRef<AbortController | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const redownloadUnmountedRef = useRef(false);

  const isRedownloading = redownloading || Boolean(activeJob);
  const effectiveJobId = jobId ?? activeJob?.id ?? null;
  const effectiveQueued = activeJob ? activeJob.status === "QUEUED" : redownloadQueued;
  const effectiveProgress = activeJob ? activeJob.progress : redownloadProgress;
  const effectiveTotalBytes = activeJob?.totalBytes ?? redownloadTotalBytes;
  const effectiveStage = activeJob?.stage ?? redownloadStage;

  // 페이지를 떠나면 진행률 받기만 멈춘다. 다운로드는 서버에서 끝까지 이어지고, 취소는 취소 버튼(DELETE)으로만 한다
  useEffect(() => {
    redownloadUnmountedRef.current = false;
    return () => {
      redownloadUnmountedRef.current = true;
      redownloadAbortRef.current?.abort();
    };
  }, [id]);

  // 파일 선택 창: Esc로 닫기 + 배경 스크롤 잠금
  useEffect(() => {
    if (!showFileBrowser) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setShowFileBrowser(false); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [showFileBrowser]);

  const loadFs = async (path: string) => {
    setFsError("");
    setFsLoading(true);
    try {
      const res = await fetch(`/api/fs?path=${encodeURIComponent(path)}`, {
        headers: { "ngrok-skip-browser-warning": "true" }
      });
      const data = await res.json();
      if (res.ok) {
        setFsItems(data.items || []);
        setCurrentPath(data.path || "");
        setParentPath(data.parentPath || "");
      } else {
        setFsError(data.error || "폴더를 불러오지 못했습니다.");
      }
    } catch {
      setFsError("폴더를 불러오는 중 오류가 발생했습니다.");
    } finally {
      setFsLoading(false);
    }
  };

  const updateThumbnailPath = (value: string) => {
    setThumbnailPath(value);
    setThumbFailed(false);
  };

  const openFileBrowser = (target: "video" | "thumbnail") => {
    setBrowseTarget(target);
    setShowFileBrowser(true);
    loadFs("");
  };

  const handleUpdate = async () => {
    const inputError = recordedDateError(recordedAt) || validateLyricsInput(lyrics, lyricsOffsetMs);
    if (inputError) { setError(inputError); return; }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/media/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true"
        },
        body: JSON.stringify({
          title,
          sourceUrl,
          ...(isAdmin ? { filePath, thumbnailPath } : {}),
          personName,
          tagsString: tags,
          memo,
          recordedAt: recordedAt || null,
          lyrics,
          lyricsOffsetMs,
        })
      });
      if (res.ok) {
        toast("변경 사항을 저장했습니다.", "success");
        router.push(`/play/${id}`);
      } else {
        const data = await res.json();
        setError(data.error || "저장에 실패했습니다.");
        setSaving(false);
      }
    } catch (err: unknown) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/media/${id}`, {
        method: "DELETE",
        headers: { "ngrok-skip-browser-warning": "true" }
      });
      if (res.ok) {
        const data = await res.json();
        toastTrash("영상을 휴지통으로 이동했습니다.", data.trashed);
        router.replace("/");
        router.refresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setDeleteError(data.error || `삭제에 실패했습니다. (${res.status})`);
        setDeleting(false);
      }
    } catch (err: unknown) {
      setDeleteError((err as Error).message);
      setDeleting(false);
    }
  };

  const handleCancelRedownload = async () => {
    if (!effectiveJobId) return;
    setRedownloadCanceling(true);
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(id)}/redownload?job=${encodeURIComponent(effectiveJobId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await refreshDownloads();
    } catch {
      toast("취소 요청을 전달하지 못했습니다. 다시 시도해 주세요.", "error");
    } finally {
      if (!redownloadUnmountedRef.current) setRedownloadCanceling(false);
    }
  };

  const handleRedownload = async () => {
    if (!id || !sourceUrl || isRedownloading) return;
    const controller = new AbortController();
    redownloadAbortRef.current = controller;
    setJobId(null);
    setRedownloading(true);
    setRedownloadCanceling(false);
    setRedownloadError("");
    setRedownloadProgress(0);
    setRedownloadStage(null);
    setRedownloadTotalBytes(null);
    setRedownloadSizeEstimated(false);

    try {
      const res = await fetch(`/api/media/${id}/redownload`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true"
        },
        body: JSON.stringify({ quality: redownloadQuality }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        setRedownloadError(errorData.error || "다시 받기에 실패했습니다.");
        return;
      }

      setJobId(res.headers.get("X-Download-Job"));
      void refreshDownloads();
      if (!res.body) {
        setRedownloadError("서버 응답을 읽을 수 없습니다.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let canceled = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          if (!part.trim()) continue;
          try {
            const data = JSON.parse(part);
            if (data.canceled) {
              canceled = true;
              break;
            }
            if (data.error) {
              setRedownloadError(data.error);
              return;
            }
            if (data.progress !== undefined) {
              setRedownloadQueued(data.status === "QUEUED");
              setRedownloadStage(data.stage ?? null);
              setRedownloadProgress(data.progress);
              setRedownloadTotalBytes(typeof data.totalBytes === "number" && data.totalBytes > 0 ? data.totalBytes : null);
              setRedownloadSizeEstimated(Boolean(data.estimated));
            }
            if (data.success) {
              setFilePath(data.media.filePath || "");
              updateThumbnailPath(data.media.thumbnailPath || "");
              setRedownloadProgress(0);
              toast("다시 받기가 완료됐습니다!", "success");
            }
          } catch {
            // parsing error for partial chunks
          }
        }
        if (canceled) break;
      }

      if (canceled) {
        if (!redownloadUnmountedRef.current) {
          setRedownloadProgress(0);
          toast("다운로드를 취소했습니다.", "info");
        }
      }
    } catch (err: unknown) {
      const isAborted = (err instanceof DOMException && err.name === "AbortError");
      if (isAborted) {
        if (!redownloadUnmountedRef.current) {
          setRedownloadProgress(0);
          toast("다운로드를 취소했습니다.", "info");
        }
      } else if (!redownloadUnmountedRef.current) {
        setRedownloadError((err as Error).message);
      }
    } finally {
      if (redownloadAbortRef.current === controller) redownloadAbortRef.current = null;
      if (!redownloadUnmountedRef.current) {
        setRedownloading(false);
        setRedownloadCanceling(false);
        setRedownloadStage(null);
      }
    }
  };

  const thumb = getThumbnailSrc(id, thumbnailPath);
  const tagList = parseTagInput(tags);

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">미디어 수정</h1>
          <p className="page-subtitle">{media.title}</p>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <Icon name="alertCircle" size={18} />
          <div className="alert-body">{error}</div>
        </div>
      )}

      {thumb && (
        <div className="edit-thumb">
          {thumbFailed ? (
            <span className="thumb-placeholder">
              <Icon name="image" size={32} strokeWidth={1.5} />
            </span>
          ) : (
            <Image src={thumb} alt="" fill unoptimized onError={() => setThumbFailed(true)} />
          )}
        </div>
      )}

      {/* 기본 정보 */}
      <section className="card" aria-labelledby="edit-basic-title">
        <div className="card-header">
          <h2 className="card-title" id="edit-basic-title">
            <Icon name="info" size={18} />
            기본 정보
          </h2>
        </div>
        <div className="card-body">
          <div className="field">
            <label className="field-label" htmlFor="edit-title">제목</label>
            <input
              id="edit-title"
              type="text"
              className="input-field"
              value={title}
              onChange={e => setTitle(e.target.value)}
            />
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="edit-person">인물</label>
              <div className="input-group">
                <Icon name="user" size={17} className="input-icon" />
                <PersonOptions
                  id="edit-person"
                  type="text"
                  value={personName}
                  onChange={setPersonName}
                  persons={persons}
                />
              </div>
            </div>
            <RecordedDateField id="edit-date" value={recordedAt} onChange={setRecordedAt} />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="edit-tags">
              태그 <span className="field-optional">쉼표로 구분</span>
            </label>
            <div className="input-group">
              <Icon name="tag" size={17} className="input-icon" />
              <input
                id="edit-tags"
                type="text"
                className="input-field"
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
            <label className="field-label" htmlFor="edit-memo">메모</label>
            <textarea
              id="edit-memo"
              className="input-field"
              value={memo}
              onChange={e => setMemo(e.target.value)}
            />
          </div>
        </div>
      </section>

      <LyricsEditor title={title} value={lyrics} offsetMs={lyricsOffsetMs} onChange={setLyrics} onOffsetChange={setLyricsOffsetMs} />

      {/* 파일 · 원본 */}
      <section className="card" aria-labelledby="edit-files-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="edit-files-title">
              <Icon name="folder" size={18} />
              파일
            </h2>
            <p className="card-desc">원본 링크와 저장된 영상·썸네일 위치를 관리합니다.</p>
          </div>
        </div>
        <div className="card-body">
          <div className="field">
            <label className="field-label" htmlFor="edit-source">원본 URL</label>
            <div className="input-group">
              <Icon name="link" size={17} className="input-icon" />
              <input
                id="edit-source"
                type="text"
                className="input-field"
                value={sourceUrl}
                onChange={e => setSourceUrl(e.target.value)}
              />
            </div>
          </div>

          {isAdmin && (
            <>
              <div className="field">
                <label className="field-label" htmlFor="edit-file">로컬 파일 경로</label>
                <div className="path-row">
                  <input
                    id="edit-file"
                    type="text"
                    className="input-field"
                    value={filePath}
                    onChange={e => setFilePath(e.target.value)}
                    placeholder="예: /media/video.mp4"
                  />
                  <button type="button" className="btn btn-secondary" onClick={() => openFileBrowser("video")}>
                    <Icon name="folder" size={16} />
                    찾기
                  </button>
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="edit-thumb">썸네일 경로</label>
                <div className="path-row">
                  <input
                    id="edit-thumb"
                    type="text"
                    className="input-field"
                    value={thumbnailPath}
                    onChange={e => updateThumbnailPath(e.target.value)}
                    placeholder="예: /media/thumb.webp"
                  />
                  <button type="button" className="btn btn-secondary" onClick={() => openFileBrowser("thumbnail")}>
                    <Icon name="folder" size={16} />
                    찾기
                  </button>
                </div>
              </div>
            </>
          )}

          {sourceUrl && (
            <div className="subpanel">
              <h3 className="subpanel-title">
                <Icon name="refresh" size={16} />
                원본에서 다시 받기
              </h3>
              {redownloadError && (
                <div className="alert alert-error" role="alert">
                  <Icon name="alertCircle" size={18} />
                  <div className="alert-body">{redownloadError}</div>
                </div>
              )}
              <div className="path-row">
                <select
                  className="input-field"
                  value={redownloadQuality}
                  onChange={e => setRedownloadQuality(e.target.value)}
                  disabled={isRedownloading}
                  aria-label="다시 받을 화질"
                >
                  {QUALITY_OPTIONS.map(o => (
                    <option key={o.value} value={o.value}>{o.label} ({o.description})</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleRedownload}
                  disabled={isRedownloading}
                >
                  {isRedownloading ? <span className="spinner" /> : <Icon name="download" size={16} />}
                  {isRedownloading
                    ? (redownloadCanceling
                        ? "취소 중..."
                        : effectiveQueued
                          ? "다운로드 대기 중"
                          : effectiveStage === "merging"
                            ? "영상·음성 병합 중"
                            : effectiveStage === "transferring"
                              ? (effectiveProgress > 0 ? `저장소 이동 중 ${effectiveProgress.toFixed(1)}%` : "저장소로 이동 중...")
                              : effectiveStage === "finalizing"
                                ? "마무리 중..."
                                : effectiveProgress > 0
                                  ? `${effectiveProgress.toFixed(1)}%`
                                  : "준비 중... 0%")
                    : "다운로드"}
                </button>
                {isRedownloading && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={handleCancelRedownload}
                    disabled={redownloadCanceling || !effectiveJobId}
                    title="진행 중인 다운로드를 취소합니다"
                  >
                    <Icon name="x" size={16} />
                    취소
                  </button>
                )}
              </div>
              {isRedownloading && (
                <div className="download-progress">
                  <div className="download-progress-head">
                    <span>
                      전체 용량: {effectiveTotalBytes === null ? "확인 중" : `${redownloadSizeEstimated ? "약 " : ""}${formatFileSize(effectiveTotalBytes)}`}
                    </span>
                    <span>페이지를 떠나도 다운로드는 계속됩니다</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="다시 받기 진행률"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={effectiveProgress}
                    className={effectiveProgress > 0 && effectiveStage !== "merging" && effectiveStage !== "finalizing" ? "progress" : "progress is-indeterminate"}
                  >
                    <div className="progress-bar" style={effectiveProgress > 0 && effectiveStage !== "merging" && effectiveStage !== "finalizing" ? { width: `${effectiveProgress}%` } : undefined} />
                  </div>
                </div>
              )}
            </div>
          )}

          {filePath.trim() && Boolean(getLinkConversionPlayback(media.sourceUrl)) && sourceUrl === (media.sourceUrl || "") && (
            <div className="subpanel">
              <h3 className="subpanel-title">
                <Icon name="link" size={16} />
                링크 재생으로 전환
              </h3>
              <p className="field-hint" style={{ marginBottom: "0.65rem" }}>
                PC의 영상 파일을 지우고 원본 링크 스트리밍 모드로 전환합니다. 댓글·즐겨찾기·마커·가사는 유지됩니다.
              </p>
              <ConvertToLinkButton
                mediaId={id}
                onConverted={updated => {
                  setFilePath("");
                  if (updated.thumbnailPath) updateThumbnailPath(updated.thumbnailPath);
                }}
              />
            </div>
          )}
        </div>
      </section>

      {/* 저장 — 하단 고정 */}
      <div className="action-bar">
        <div className="action-bar-row">
          <Link href={`/play/${id}`} className="btn btn-secondary btn-lg">취소</Link>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={handleUpdate}
            disabled={saving || deleting}
          >
            {saving ? <span className="spinner" /> : <Icon name="checkCircle" size={18} />}
            {saving ? "저장 중..." : "저장"}
          </button>
        </div>
      </div>

      {/* 삭제 */}
      <section className="card danger-zone" aria-labelledby="edit-danger-title">
        <div className="card-body">
          {!confirmingDelete ? (
            <>
              <div className="danger-zone-text">
                <strong id="edit-danger-title">미디어 삭제</strong>
                <span>휴지통으로 옮깁니다. 파일과 관련 정보는 보존하며 설정에서 복원할 수 있습니다.</span>
              </div>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => { setDeleteError(""); setConfirmingDelete(true); }}
                disabled={saving || deleting}
              >
                <Icon name="trash" size={16} />
                삭제
              </button>
            </>
          ) : (
            <div className="danger-confirm" role="group" aria-label="미디어 삭제 확인" aria-live="polite">
              <p>이 미디어를 휴지통으로 옮길까요? 설정의 휴지통에서 복원할 수 있습니다.</p>
              {deleteError && <p role="alert" className="field-error">{deleteError}</p>}
              <div className="action-bar-row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { setConfirmingDelete(false); setDeleteError(""); }}
                  disabled={deleting}
                >
                  취소
                </button>
                <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={deleting}>
                  {deleting ? <span className="spinner" /> : <Icon name="trash" size={16} />}
                  {deleting ? "삭제 중..." : "정말 삭제"}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {showFileBrowser && typeof document !== "undefined" && createPortal(
        <div
          className="modal-backdrop"
          onClick={e => { if (e.target === e.currentTarget) setShowFileBrowser(false); }}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="file-browser-title">
            <div className="modal-header">
              <h2 className="modal-title" id="file-browser-title">
                {browseTarget === "video" ? "영상 파일 선택" : "썸네일 파일 선택"}
              </h2>
              <button type="button" className="icon-btn" onClick={() => setShowFileBrowser(false)} aria-label="닫기" title="닫기" autoFocus>
                <Icon name="x" size={18} />
              </button>
            </div>

            <form className="modal-toolbar" onSubmit={e => { e.preventDefault(); loadFs(currentPath); }}>
              <div className="input-group" style={{ flex: 1, minWidth: 0 }}>
                <Icon name="folder" size={16} className="input-icon" />
                <input
                  type="text"
                  className="input-field"
                  value={currentPath}
                  onChange={e => setCurrentPath(e.target.value)}
                  placeholder="드라이브를 선택하거나 경로를 입력하세요"
                  aria-label="폴더 경로"
                />
              </div>
              <button type="submit" className="btn btn-secondary">이동</button>
            </form>

            <div className="modal-body">
              {fsError && (
                <div className="alert alert-error" role="alert" style={{ margin: "0.5rem" }}>
                  <Icon name="alertCircle" size={18} />
                  <div className="alert-body">{fsError}</div>
                </div>
              )}
              {fsLoading ? (
                <div className="modal-status">
                  <span className="spinner" />
                  불러오는 중...
                </div>
              ) : (
                <ul className="file-list">
                  {parentPath && (
                    <li>
                      <button type="button" className="file-item is-dir" onClick={() => loadFs(parentPath)}>
                        <Icon name="folderUp" size={18} />
                        <span>.. (상위 폴더)</span>
                      </button>
                    </li>
                  )}
                  {fsItems.map((item, idx) => (
                    <li key={idx}>
                      <button
                        type="button"
                        className={`file-item${item.isDir ? " is-dir" : ""}`}
                        onClick={() => {
                          if (item.isDir) {
                            loadFs(item.path);
                          } else {
                            if (browseTarget === "video") {
                              setFilePath(item.path);
                            } else {
                              updateThumbnailPath(item.path);
                            }
                            setShowFileBrowser(false);
                          }
                        }}
                      >
                        <Icon name={item.isDir ? "folder" : "file"} size={18} />
                        <span className="file-item-name">{item.name}</span>
                      </button>
                    </li>
                  ))}
                  {!fsError && fsItems.length === 0 && (
                    <li className="modal-status">이 폴더는 비어 있습니다.</li>
                  )}
                </ul>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
