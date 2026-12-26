"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import DownloadStorageStatus from "@/components/DownloadStorageStatus";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import { formatFileSize } from "@/lib/format-file-size";
import type { ChapterBackfillStatus } from "@/lib/chapter-backfill";
import type { DownloadStorageStatus as StorageStatus } from "@/lib/media-storage";
import { useDownloads } from "@/lib/use-downloads";

interface StorageInfo {
  mediaCount: number;
  libraryBytes: number;
  missingFiles: number;
  /** 저장 폴더(NAS)에 연결되지 않아 확인하지 못한 영상 수 */
  offlineFiles: number;
  downloadDir: string;
  status: StorageStatus;
}

const fetchStorage = (): Promise<StorageInfo | null> =>
  fetch("/api/library/storage")
    .then(res => (res.ok ? res.json() : null))
    .catch(() => null);

// 챕터 가져오기는 서버에서 영상마다 몇 초씩 걸려, 진행 중이면 이 간격으로 상황을 다시 읽는다
const CHAPTER_POLL_MS = 2000;

const fetchChapterStatus = (init?: RequestInit): Promise<ChapterBackfillStatus | null> =>
  fetch("/api/library/fetch-chapters", init)
    .then(res => (res.ok ? res.json() : null))
    .catch(() => null);

/** 설정 화면의 저장 공간·라이브러리 도구 (로그인 사용자) */
export default function LibraryTools({ savedPath, storageRevision }: { savedPath: string; storageRevision: number }) {
  const session = useSession();
  const { storage: liveStatus, storageProblem, paused } = useDownloads(Boolean(session));
  const toast = useToast();
  const [showDetailedStorage, setShowDetailedStorage] = useState(false);
  const shouldLoadStorage = Boolean(session && (session.role !== "ADMIN" || showDetailedStorage));
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [chapters, setChapters] = useState<ChapterBackfillStatus | null>(null);

  useEffect(() => {
    if (!shouldLoadStorage) return;
    let alive = true;
    fetchStorage().then(data => { if (alive && data) setStorage(data); });
    return () => { alive = false; };
  }, [session, savedPath, storageRevision, shouldLoadStorage]);

  useEffect(() => {
    if (!session) return;
    let alive = true;
    fetchChapterStatus().then(data => { if (alive) setChapters(data); });
    return () => { alive = false; };
  }, [session]);

  useEffect(() => {
    if (!chapters?.running) return;
    let alive = true;
    let failedAttempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      timer = setTimeout(async () => {
        const data = await fetchChapterStatus();
        if (!alive) return;
        if (!data) {
          failedAttempts++;
          if (failedAttempts < 5) poll();
          return;
        }
        failedAttempts = 0;
        setChapters(data);
        if (!data.running) {
          toast(`챕터 가져오기를 마쳤습니다. ${data.found}개 영상에 챕터를 저장했습니다.`, "success");
        }
      }, CHAPTER_POLL_MS);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [chapters, toast]);

  if (!session) return null;

  const fetchChapters = async () => {
    const data = await fetchChapterStatus({ method: "POST" });
    if (!data) {
      toast("챕터 가져오기를 시작하지 못했습니다.", "error");
      return;
    }
    setChapters(data);
    if (!data.running) toast("챕터를 확인할 영상이 없습니다.", "info");
  };

  const refreshInfo = async () => {
    setRefreshing(true);
    const res = await fetch("/api/library/refresh-info", { method: "POST" }).catch(() => null);
    setRefreshing(false);
    if (!res?.ok) {
      toast("영상 정보를 새로 읽지 못했습니다.", "error");
      return;
    }
    const { checked, updated, failed } = await res.json();
    toast(
      checked === 0
        ? "모든 영상의 정보가 이미 채워져 있습니다."
        : `${updated}개 영상의 정보를 채웠습니다.${failed > 0 ? ` (파일이 없는 영상 ${failed}개)` : ""}`,
      failed > 0 && updated === 0 ? "error" : "success"
    );
    if (shouldLoadStorage) {
      const data = await fetchStorage();
      if (data) setStorage(data);
    }
  };

  const status = liveStatus ?? storage?.status ?? null;
  const disk = status?.disk;
  const usedRatio = disk && disk.totalBytes > 0 ? (disk.totalBytes - disk.freeBytes) / disk.totalBytes : 0;
  const lowSpace = disk && disk.freeBytes < 10 * 1024 ** 3;

  return (
    <div className="stack settings-tools">
      {session.role === "ADMIN" && !showDetailedStorage && (
        <button type="button" className="btn btn-secondary" onClick={() => setShowDetailedStorage(true)}>
          <Icon name="hardDrive" size={16} /> 전체 파일·미리보기 실제 용량 확인
        </button>
      )}
      {shouldLoadStorage && <section className="card" aria-labelledby="settings-storage-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="settings-storage-title">
              <Icon name="hardDrive" size={18} />
              저장 공간
            </h2>
            <p className="card-desc">라이브러리가 쓰는 용량과 저장 폴더가 있는 디스크의 남은 공간입니다.</p>
          </div>
        </div>
        <div className="card-body">
          <DownloadStorageStatus storage={status} waiting={storageProblem} paused={paused} />
          {!storage ? (
            <div className="skeleton" style={{ height: 96, borderRadius: 12 }} aria-label="불러오는 중" />
          ) : (
            <>
              <dl className="storage-stats">
                <div>
                  <dt>저장된 영상</dt>
                  <dd>{storage.mediaCount.toLocaleString()}개</dd>
                </div>
                <div>
                  <dt>라이브러리 용량</dt>
                  <dd>{formatFileSize(storage.libraryBytes)}</dd>
                </div>
              </dl>
              {disk && (
                <div
                  className={`progress storage-bar${lowSpace ? " is-low" : ""}`}
                  role="progressbar"
                  aria-label="디스크 사용량"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(usedRatio * 100)}
                >
                  <div className="progress-bar" style={{ width: `${usedRatio * 100}%` }} />
                </div>
              )}
              <p className="field-hint">
                저장 폴더: <code>{storage.downloadDir}</code>
                {disk && ` · 전체 ${formatFileSize(disk.totalBytes)} 중 ${Math.round(usedRatio * 100)}% 사용`}
              </p>
              {storage.missingFiles > 0 && (
                <div className="alert alert-warning" role="status">
                  <Icon name="alertTriangle" size={18} />
                  <div className="alert-body">파일을 찾을 수 없는 영상이 {storage.missingFiles}개 있습니다. {session.role === "ADMIN" && <a href="#media-reconnect">옮긴 영상 다시 연결</a>}</div>
                </div>
              )}
              {storage.offlineFiles > 0 && (
                <div className="alert alert-warning" role="status">
                  <Icon name="alertTriangle" size={18} />
                  <div className="alert-body">저장 폴더(NAS)에 연결할 수 없어 영상 {storage.offlineFiles}개를 확인하지 못했습니다. 사용량에서 빠져 있습니다.</div>
                </div>
              )}
            </>
          )}
        </div>
      </section>}

      <section className="card" aria-labelledby="settings-tools-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="settings-tools-title">
              <Icon name="database" size={18} />
              라이브러리 도구
            </h2>
            <p className="card-desc">영상 정보를 채우거나 라이브러리를 내보냅니다.</p>
          </div>
        </div>
        <div className="card-body">
          <div className="tool-row">
            <div className="tool-row-text">
              <strong>영상 정보 새로고침</strong>
              <span>길이·해상도·용량이 비어 있는 기존 영상을 파일에서 읽어 채웁니다.</span>
            </div>
            <button type="button" className="btn btn-secondary" onClick={refreshInfo} disabled={refreshing}>
              {refreshing ? <span className="spinner" /> : <Icon name="refresh" size={16} />}
              {refreshing ? "읽는 중..." : "새로고침"}
            </button>
          </div>
          <div className="tool-row">
            <div className="tool-row-text">
              <strong>챕터 가져오기</strong>
              <span>
                챕터가 없는 기존 영상의 원본 주소에서 챕터만 읽어 채웁니다. 영상은 다시 받지 않으며, 영상마다 몇 초씩 걸립니다.
                {chapters && (chapters.running || chapters.checked > 0) && (
                  <span className="field-hint" role="status">
                    {chapters.running ? `${chapters.checked}/${chapters.total}개 확인 중 · ` : `${chapters.checked}개 확인 · `}
                    {chapters.found}개 영상에 챕터 저장{chapters.failed > 0 ? ` · ${chapters.failed}개 실패` : ""}
                  </span>
                )}
              </span>
            </div>
            <button type="button" className="btn btn-secondary" onClick={fetchChapters} disabled={chapters?.running}>
              {chapters?.running ? <span className="spinner" /> : <Icon name="listVideo" size={16} />}
              {chapters?.running ? "가져오는 중..." : "가져오기"}
            </button>
          </div>
          <div className="tool-row">
            <div className="tool-row-text">
              <strong>라이브러리 내보내기</strong>
              <span>영상 목록·인물·태그·내 재생목록·즐겨찾기를 JSON 파일로 저장합니다. 영상 파일은 포함되지 않습니다.</span>
            </div>
            <a href="/api/library/export" className="btn btn-secondary" download>
              <Icon name="download" size={16} />
              내보내기
            </a>
          </div>
          {session.role === "ADMIN" && (
            <div className="tool-row">
              <div className="tool-row-text">
                <strong>데이터베이스 백업</strong>
                <span>계정·댓글을 포함한 전체 데이터베이스 파일을 내려받습니다. 안전한 곳에 보관하세요.</span>
              </div>
              <a href="/api/library/backup" className="btn btn-secondary" download>
                <Icon name="database" size={16} />
                백업 받기
              </a>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
