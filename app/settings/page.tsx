"use client";

import { useState, useEffect } from "react";
import Icon from "@/components/Icon";
import LibraryTools from "@/components/LibraryTools";
import DiscoveryConnection from "@/components/DiscoveryConnection";
import SystemStatus from "@/components/SystemStatus";
import { useSession } from "@/app/providers";
import RecoveryTools from "@/components/RecoveryTools";
import MediaFileBackupTools from "@/components/MediaFileBackupTools";
import LocalImportTools, { WriteInfoFilesButton } from "@/components/LocalImportTools";
import FileIntegrity from "@/components/FileIntegrity";
import StorageInspection from "@/components/StorageInspection";
import "@/app/storage-inspection.css";
import ThemeStudio from "@/components/ThemeStudio";
import SettingsNav from "@/components/SettingsNav";
import ArtistOnboardingCard from "@/components/ArtistOnboardingCard";
import WebPushSettings from "@/components/WebPushSettings";
import { PlayerGestureSettings } from "@/components/MobilePlaybackControls";
import { notifySharedStorageChanged } from "@/lib/use-shared-storage";
import { refreshDownloads } from "@/lib/use-downloads";

type SaveMessage = { type: "success" | "error"; text: string };
type RelocateOffer = { from: string; to: string; count: number; found: number; skipped: number; skippedThumbnails: number };
type RelocateSource = { from: string; count: number };

export default function SettingsPage() {
  const session = useSession();
  const isAdmin = session?.role === "ADMIN";
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [sharedStorage, setSharedStorage] = useState(false);
  const [downloadPath, setDownloadPath] = useState("");
  const [savedPath, setSavedPath] = useState("");
  const [relocate, setRelocate] = useState<RelocateOffer | null>(null);
  const [relocateScan, setRelocateScan] = useState<{ target: string; sources: RelocateSource[] } | null>(null);
  const [checkingFrom, setCheckingFrom] = useState<string | null>(null);
  const [manualFrom, setManualFrom] = useState("");
  const [relocating, setRelocating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SaveMessage | null>(null);
  const [storageRevision, setStorageRevision] = useState(0);
  const [artistPickerOpen, setArtistPickerOpen] = useState(false);
  const [followRevision, setFollowRevision] = useState(0);

  const relocateSources = savedPath.trim() && relocateScan?.target === savedPath.trim() ? relocateScan.sources : [];

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    fetch("/api/settings", { cache: "no-store", signal: controller.signal })
      .then(async res => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || typeof data !== "object") {
          throw new Error(data?.error || `설정을 불러오지 못했습니다 (${res.status})`);
        }
        return data as Record<string, unknown>;
      })
      .then(data => {
        if (controller.signal.aborted) return;
        const nextPath = typeof data.DOWNLOAD_PATH === "string" ? data.DOWNLOAD_PATH : "";
        setDownloadPath(nextPath);
        setSavedPath(nextPath);
        setRegistrationOpen(data.REGISTRATION_OPEN === "true");
        setSharedStorage(data.SHARED_STORAGE === "true");
        setLoadError(null);
        setLoaded(true);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        console.error(error);
        setLoaded(false);
        setLoadError(error instanceof Error ? error.message : "설정을 불러오지 못했습니다. 다시 시도해 주세요.");
      });
    return () => controller.abort();
  }, [isAdmin, loadAttempt]);

  useEffect(() => {
    const target = savedPath.trim();
    if (!isAdmin || !target) return;
    const controller = new AbortController();
    fetch("/api/library/relocate", { cache: "no-store", signal: controller.signal })
      .then(async res => {
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!controller.signal.aborted && Array.isArray(data?.sources)) {
          setRelocateScan({ target, sources: data.sources });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isAdmin, savedPath, session?.secretMode, storageRevision]);

  const checkRelocate = async (from: string, to: string, reportEmpty = true) => {
    const cleanFrom = from.trim();
    const cleanTo = to.trim();
    if (!cleanFrom || !cleanTo) return;
    setCheckingFrom(cleanFrom);
    if (reportEmpty) setMessage(null);
    try {
      const check = await fetch("/api/library/relocate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: cleanFrom, to: cleanTo, apply: false }),
      });
      const found = await check.json().catch(() => null);
      if (!check.ok) {
        setRelocate(null);
        setMessage({ type: "error", text: found?.error || "이전 경로를 확인하지 못했습니다." });
        return;
      }
      if (found?.count) {
        setRelocate({
          from: cleanFrom,
          to: cleanTo,
          count: found.count,
          found: found.found,
          skipped: found.skipped,
          skippedThumbnails: found.skippedThumbnails,
        });
      } else {
        setRelocate(null);
        if (reportEmpty) {
          setMessage({ type: "error", text: `이전 경로 ${cleanFrom}을(를) 가리키는 영상이 없습니다.` });
        }
      }
    } catch {
      setMessage({ type: "error", text: "이전 경로를 확인하는 중 오류가 발생했습니다." });
    } finally {
      setCheckingFrom(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ DOWNLOAD_PATH: downloadPath, REGISTRATION_OPEN: String(registrationOpen), SHARED_STORAGE: String(sharedStorage) })
      });
      if (res.ok) {
        setMessage({ type: "success", text: "설정을 저장했습니다." });
        notifySharedStorageChanged(sharedStorage);
        const from = savedPath.trim(), to = downloadPath.trim();
        setSavedPath(downloadPath);
        if (from !== to) void refreshDownloads();
        setRelocate(null);
        // 저장 경로를 바꿨으면 옛 경로를 가리키는 영상이 있는지 세어 바꿀지 묻는다 (NAS 주소 변경 등)
        if (from && to && from.toLowerCase() !== to.toLowerCase()) {
          await checkRelocate(from, to, false);
        }
      } else {
        const data = await res.json().catch(() => null);
        setMessage({ type: "error", text: data?.error || "설정 저장에 실패했습니다." });
      }
    } catch {
      setMessage({ type: "error", text: "설정을 저장하는 중 오류가 발생했습니다." });
    } finally {
      setSaving(false);
    }
  };

  const applyRelocate = async () => {
    if (!relocate) return;
    setRelocating(true);
    try {
      const res = await fetch("/api/library/relocate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: relocate.from, to: relocate.to, apply: true }) });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        const text = [
          `${data.count}개 변경 · ${data.skipped}개 보류`,
          data.skippedThumbnails > 0 ? `확인 보류 썸네일 ${data.skippedThumbnails}개` : "",
          data.backup ? `변경 전 DB 백업 ${data.backup}` : "",
        ].filter(Boolean).join(" · ");
        setMessage({ type: data.count ? "success" : "error", text });
        setStorageRevision(revision => revision + 1);
        setRelocate(null);
      } else {
        setMessage({ type: "error", text: data?.error || "영상 경로를 바꾸지 못했습니다." });
      }
    } catch {
      setMessage({ type: "error", text: "영상 경로를 바꾸는 중 오류가 발생했습니다." });
    } finally {
      setRelocating(false);
    }
  };

  const sections = [
    { id: "theme-studio", label: "화면 꾸미기", short: "화면" },
    ...(session ? [{ id: "artist-onboarding-settings", label: "관심 가수·알림", short: "알림" }] : []),
    { id: "player-gesture-settings", label: "재생 제스처", short: "재생" },
    ...(isAdmin ? [{ id: "download-path-settings", label: "저장 경로", short: "저장 경로" }, { id: "storage-dashboard", label: "용량·파일 점검", short: "용량·점검" }] : []),
    ...(session ? [{ id: "discovery-connection", label: "외부 검색 연결", short: "연결" }, { id: "trash", label: "백업·복원·휴지통", short: "백업·휴지통" }] : []),
    ...(isAdmin ? [{ id: "media-import", label: "NAS 가져오기", short: "NAS 가져오기" }] : []),
  ];

  return (
    <div className="page-narrow settings-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">설정</h1>
          <p className="page-subtitle">영상 저장 위치 등 앱 환경을 관리합니다.</p>
        </div>
      </div>

      <SettingsNav items={sections} />
      <ThemeStudio />
      {session && (
        <section className="card" id="artist-onboarding-settings" aria-labelledby="artist-onboarding-settings-title">
          <div className="card-header">
            <div>
              <h2 className="card-title" id="artist-onboarding-settings-title">
                <Icon name="heart" size={18} />
                관심 가수 선택
              </h2>
              <p className="card-desc">홈 오늘의 한 장 추천과 새 무대 알림에 반영되는 관심 가수를 관리합니다.</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setArtistPickerOpen(true)}>
              관심 가수 선택 열기
            </button>
          </div>
        </section>
      )}
      {artistPickerOpen && session && (
        <ArtistOnboardingCard
          mode="dialog"
          onComplete={() => setFollowRevision(v => v + 1)}
          onClose={() => setArtistPickerOpen(false)}
        />
      )}
      <WebPushSettings refreshKey={followRevision} />
      <PlayerGestureSettings />
      {isAdmin && <form className="card" id="download-path-settings" onSubmit={e => { e.preventDefault(); handleSave(); }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Icon name="folder" size={18} />
              저장 경로
            </h2>
            <p className="card-desc">새로 다운로드하는 영상이 저장될 폴더입니다.</p>
          </div>
        </div>

        <div className="card-body">
          <div className="field">
            <label className="field-label" htmlFor="settings-download-path">동영상 저장 경로</label>
            <div className="input-group">
              <Icon name="folder" size={17} className="input-icon" />
              <input
                id="settings-download-path"
                type="text"
                className="input-field"
                placeholder={loaded ? "D:\\Videos\\Archive" : "불러오는 중..."}
                value={downloadPath}
                onChange={e => setDownloadPath(e.target.value)}
                disabled={!loaded}
                aria-describedby="settings-download-path-hint"
              />
            </div>
            <p className="field-hint" id="settings-download-path-hint">
              영상을 저장할 폴더의 절대 경로를 입력하세요 (예: <code>D:\Videos\Archive</code>, NAS는 <code>\\NAS이름\공유폴더</code>).
              비워 두면 아래 서버 상태에 표시된 사진·자막 폴더를 사용합니다.
            </p>
          </div>
          <label className="field">
            <span><input type="checkbox" checked={sharedStorage} disabled={!loaded} onChange={e => setSharedStorage(e.target.checked)} /> 다른 PC의 서버와 이 폴더를 같이 씀</span>
            <span className="field-hint">켜면 영구 삭제·링크로 바꾸기·다시 받기에서 NAS 파일은 지우지 않고 이 서버 목록에서만 뺍니다. 다른 서버는 계속 볼 수 있습니다. 파일을 정말 지우려면 두 서버에서 모두 뺀 뒤 NAS에서 직접 지우세요. 영상의 인물·태그·메모는 NAS에 정보 파일(<code>영상이름.info.json</code>)로 남겨 다른 서버가 가져갈 수 있게 합니다(시크릿 영상은 숨김 여부와 인물만).</span>
          </label>
          {sharedStorage && <WriteInfoFilesButton />}

          {message && (
            <div className={`alert alert-${message.type}`} role={message.type === "error" ? "alert" : "status"}>
              <Icon name={message.type === "success" ? "checkCircle" : "alertCircle"} size={18} />
              <div className="alert-body">{message.text}</div>
            </div>
          )}
          <div id="settings-relocate" className="stack">
            {savedPath.trim() && relocateSources.length > 0 && !relocate && (
              <div className="alert alert-warning" role="status">
                <Icon name="alertCircle" size={18} />
                <div className="alert-body stack">
                  <p>현재 저장 경로와 다른 이전 경로를 가리키는 영상이 있습니다. NAS 주소(IP)나 폴더가 바뀌었다면 아래에서 확인 후 일괄 변경하세요.</p>
                  <ul className="stack">
                    {relocateSources.map(source => (
                      <li key={source.from} className="btn-group" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                        <span><code>{source.from}</code> · {source.count}개</span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={checkingFrom !== null || relocating}
                          onClick={() => void checkRelocate(source.from, savedPath)}
                        >
                          {checkingFrom === source.from ? "확인 중…" : "새 위치에서 확인"}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            {relocate && (
              <div className="alert alert-warning" role="status">
                <Icon name="alertCircle" size={18} />
                <div className="alert-body">
                  <p>이전 저장 경로 <code>{relocate.from}</code>를 가리키는 영상이 {relocate.count}개 있습니다.</p>
                  <p>새 위치에서 확인 {relocate.found}개 · 확인 보류 {relocate.skipped}개{relocate.skippedThumbnails > 0 && ` · 확인 보류 썸네일 ${relocate.skippedThumbnails}개`}</p>
                  <div className="btn-group">
                    {relocate.found > 0 && <button type="button" className="btn btn-primary btn-sm" disabled={relocating} onClick={applyRelocate}>
                      {relocating ? "다시 확인 중…" : `확인된 ${relocate.found}개 경로 바꾸기`}
                    </button>}
                    <button type="button" className="btn btn-ghost btn-sm" disabled={relocating} onClick={() => setRelocate(null)}>닫기</button>
                  </div>
                </div>
              </div>
            )}
            {savedPath.trim() && (
              <details>
                <summary className="field-hint" style={{ cursor: "pointer" }}>다른 이전 경로 직접 입력</summary>
                <div className="stack" style={{ marginTop: "0.5rem" }}>
                  <div className="btn-group" style={{ alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                    <input
                      type="text"
                      className="input-field"
                      style={{ flex: "1 1 16rem" }}
                      placeholder={String.raw`\\이전NAS\공유폴더`}
                      value={manualFrom}
                      onChange={e => setManualFrom(e.target.value)}
                      disabled={checkingFrom !== null || relocating}
                      aria-label="이전 저장 경로"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!manualFrom.trim() || checkingFrom !== null || relocating}
                      onClick={() => void checkRelocate(manualFrom, savedPath)}
                    >
                      {checkingFrom === manualFrom.trim() && manualFrom.trim() ? "확인 중…" : "새 위치에서 확인"}
                    </button>
                  </div>
                </div>
              </details>
            )}
          </div>
          <label className="field"><span><input type="checkbox" checked={registrationOpen} onChange={e => setRegistrationOpen(e.target.checked)} /> 새 회원가입 허용</span><span className="field-hint">꺼도 기존 계정은 계속 로그인할 수 있습니다.</span></label>
        </div>

        <div className="card-footer">
          {loadError && (
            <div className="alert alert-error" role="alert" style={{ flex: 1 }}>
              <Icon name="alertTriangle" size={16} />
              <span>{loadError}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => { setLoadError(null); setLoadAttempt(n => n + 1); }}
              >
                다시 불러오기
              </button>
            </div>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving || !loaded}>
            {saving ? <span className="spinner" /> : <Icon name="checkCircle" size={16} />}
            {saving ? "저장 중..." : "설정 저장"}
          </button>
        </div>
      </form>}

      {isAdmin && <StorageInspection key={JSON.stringify(["storage", session.id, session.secretMode, savedPath, storageRevision])} />}
      {isAdmin && <FileIntegrity key={JSON.stringify(["integrity", session.id, session.secretMode])} />}
      <SystemStatus key={JSON.stringify(["system", session?.id, session?.secretMode])} />
      <DiscoveryConnection />
      <LibraryTools key={JSON.stringify(["library", session?.id, session?.secretMode])} savedPath={savedPath} storageRevision={storageRevision} />
      <RecoveryTools />
      {isAdmin && <MediaFileBackupTools />}
      <LocalImportTools savedPath={savedPath} onReconnected={() => setStorageRevision(revision => revision + 1)} />
    </div>
  );
}
