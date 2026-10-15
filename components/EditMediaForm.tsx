"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import PersonOptions from "@/components/PersonOptions";
import TagSuggestions from "@/components/TagSuggestions";
import { useTaxonomy } from "@/lib/use-taxonomy";
import { formatFileSize } from "@/lib/format-file-size";
import { getThumbnailSrc } from "@/lib/media-url";
import { QUALITY_OPTIONS, parseTagInput } from "@/lib/media-form";
import LyricsEditor from "@/components/LyricsEditor";
import { validateLyricsInput } from "@/lib/lyrics";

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

export default function EditMediaForm({ media }: { media: MediaItem }) {
  const router = useRouter();
  const toast = useToast();
  const { personNames, tagNames } = useTaxonomy();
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
  const [browseTarget, setBrowseTarget] = useState<"video" | "thumbnail">("video");
  const [fsItems, setFsItems] = useState<{name: string, isDir: boolean, path: string}[]>([]);
  const [currentPath, setCurrentPath] = useState("");
  const [parentPath, setParentPath] = useState("");
  const [fsError, setFsError] = useState("");
  const [fsLoading, setFsLoading] = useState(false);

  const [redownloading, setRedownloading] = useState(false);
  const [redownloadProgress, setRedownloadProgress] = useState(0);
  const [redownloadTotalBytes, setRedownloadTotalBytes] = useState<number | null>(null);
  const [redownloadSizeEstimated, setRedownloadSizeEstimated] = useState(false);
  const [redownloadQuality, setRedownloadQuality] = useState("best");
  const [redownloadError, setRedownloadError] = useState("");

  // 파일 선택 창: Esc로 닫기
  useEffect(() => {
    if (!showFileBrowser) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setShowFileBrowser(false); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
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
    const lyricsError = validateLyricsInput(lyrics, lyricsOffsetMs);
    if (lyricsError) { setError(lyricsError); return; }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/media/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true"
        },
        body: JSON.stringify({ title, sourceUrl, filePath, thumbnailPath, personName, tagsString: tags, memo, recordedAt: recordedAt || null, lyrics, lyricsOffsetMs })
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
        window.location.replace("/");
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

  const handleRedownload = async () => {
    if (!id || !sourceUrl) return;
    setRedownloading(true);
    setRedownloadError("");
    setRedownloadProgress(0);
    setRedownloadTotalBytes(null);
    setRedownloadSizeEstimated(false);

    try {
      const res = await fetch(`/api/media/${id}/redownload`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true"
        },
        body: JSON.stringify({ quality: redownloadQuality })
      });

      if (!res.ok) {
        const errorData = await res.json();
        setRedownloadError(errorData.error || "다시 받기에 실패했습니다.");
        setRedownloading(false);
        return;
      }

      if (!res.body) {
        setRedownloadError("서버 응답을 읽을 수 없습니다.");
        setRedownloading(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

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
            if (data.error) {
              setRedownloadError(data.error);
              setRedownloading(false);
              return;
            }
            if (data.progress !== undefined) {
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
      }
    } catch (err: unknown) {
      setRedownloadError((err as Error).message);
    } finally {
      setRedownloading(false);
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
                <input
                  id="edit-person"
                  type="text"
                  className="input-field"
                  value={personName}
                  onChange={e => setPersonName(e.target.value)}
                  list="edit-person-options"
                  autoComplete="off"
                />
                <PersonOptions id="edit-person-options" names={personNames} />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="edit-date">촬영 / 공개 날짜</label>
              <input
                id="edit-date"
                type="date"
                className="input-field"
                value={recordedAt}
                onChange={e => setRecordedAt(e.target.value)}
              />
            </div>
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
                  disabled={redownloading}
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
                  disabled={redownloading}
                >
                  {redownloading ? <span className="spinner" /> : <Icon name="download" size={16} />}
                  {redownloading ? (redownloadProgress > 0 ? `${redownloadProgress.toFixed(1)}%` : "준비 중... 0%") : "다운로드"}
                </button>
              </div>
              {redownloading && (
                <div className="download-progress">
                  <div className="download-progress-head">
                    <span>
                      전체 용량: {redownloadTotalBytes === null ? "확인 중" : `${redownloadSizeEstimated ? "약 " : ""}${formatFileSize(redownloadTotalBytes)}`}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="다시 받기 진행률"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={redownloadProgress}
                    className={redownloadProgress > 0 ? "progress" : "progress is-indeterminate"}
                  >
                    <div className="progress-bar" style={redownloadProgress > 0 ? { width: `${redownloadProgress}%` } : undefined} />
                  </div>
                </div>
              )}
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

      {showFileBrowser && (
        <div
          className="modal-backdrop"
          onClick={e => { if (e.target === e.currentTarget) setShowFileBrowser(false); }}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="file-browser-title">
            <div className="modal-header">
              <h2 className="modal-title" id="file-browser-title">
                {browseTarget === "video" ? "영상 파일 선택" : "썸네일 파일 선택"}
              </h2>
              <button type="button" className="icon-btn" onClick={() => setShowFileBrowser(false)} aria-label="닫기" autoFocus>
                <Icon name="x" size={18} />
              </button>
            </div>

            <form className="modal-toolbar" onSubmit={e => { e.preventDefault(); loadFs(currentPath); }}>
              <div className="input-group" style={{ flex: 1 }}>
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
        </div>
      )}
    </div>
  );
}
