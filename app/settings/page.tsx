"use client";

import { useState, useEffect } from "react";
import Icon from "@/components/Icon";
import LibraryTools from "@/components/LibraryTools";
import DiscoveryConnection from "@/components/DiscoveryConnection";
import SystemStatus from "@/components/SystemStatus";
import { useSession } from "@/app/providers";
import RecoveryTools from "@/components/RecoveryTools";
import LocalImportTools from "@/components/LocalImportTools";
import ThemeStudio from "@/components/ThemeStudio";

type SaveMessage = { type: "success" | "error"; text: string };
type RelocateOffer = { from: string; to: string; count: number; sampled: number; found: number };

export default function SettingsPage() {
  const session = useSession();
  const isAdmin = session?.role === "ADMIN";
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [downloadPath, setDownloadPath] = useState("");
  const [savedPath, setSavedPath] = useState("");
  const [relocate, setRelocate] = useState<RelocateOffer | null>(null);
  const [relocating, setRelocating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SaveMessage | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    fetch("/api/settings")
      .then(res => res.json())
      .then(data => {
        if (data.DOWNLOAD_PATH) { setDownloadPath(data.DOWNLOAD_PATH); setSavedPath(data.DOWNLOAD_PATH); }
        setRegistrationOpen(data.REGISTRATION_OPEN === "true");
      })
      .catch(console.error)
      .finally(() => setLoaded(true));
  }, [isAdmin]);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ DOWNLOAD_PATH: downloadPath, REGISTRATION_OPEN: String(registrationOpen) })
      });
      if (res.ok) {
        setMessage({ type: "success", text: "설정을 저장했습니다." });
        const from = savedPath.trim(), to = downloadPath.trim();
        setSavedPath(downloadPath);
        setRelocate(null);
        // 저장 경로를 바꿨으면 옛 경로를 가리키는 영상이 있는지 세어 바꿀지 묻는다 (NAS 주소 변경 등)
        if (from && to && from.toLowerCase() !== to.toLowerCase()) {
          const check = await fetch("/api/library/relocate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from, to, apply: false }) });
          const found = await check.json().catch(() => null);
          if (check.ok && found?.count) setRelocate({ from, to, count: found.count, sampled: found.sampled, found: found.found });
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
        setMessage({ type: "success", text: `영상 ${data.count}개의 경로를 새 저장 경로로 바꿨습니다. 바꾸기 전 DB는 ${data.backup}로 백업했습니다.` });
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

  return (
    <div className="page-narrow">
      <div className="page-header">
        <div>
          <h1 className="page-title">설정</h1>
          <p className="page-subtitle">영상 저장 위치 등 앱 환경을 관리합니다.</p>
        </div>
      </div>

      <ThemeStudio />
      {isAdmin && <form className="card" onSubmit={e => { e.preventDefault(); handleSave(); }}>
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

          {message && (
            <div className={`alert alert-${message.type}`} role={message.type === "error" ? "alert" : "status"}>
              <Icon name={message.type === "success" ? "checkCircle" : "alertCircle"} size={18} />
              <div className="alert-body">{message.text}</div>
            </div>
          )}
          {relocate && (
            <div className="alert alert-warning" role="status">
              <Icon name="alertCircle" size={18} />
              <div className="alert-body">
                <p>이전 저장 경로 <code>{relocate.from}</code>를 가리키는 영상이 {relocate.count}개 있습니다.</p>
                <p>NAS 주소가 바뀌어 같은 파일을 새 경로에서 열어야 한다면 경로를 바꾸세요. 파일은 옮기지 않습니다.</p>
                {relocate.found === 0 ? (
                  <>
                    <p><strong>새 경로에서 영상 {relocate.sampled}개를 확인했지만 하나도 찾지 못했습니다.</strong> 파일을 옮기지 않았다면 바꾸지 마세요. 바꾸면 이 영상들이 모두 &quot;파일 없음&quot;이 됩니다.</p>
                    <div className="btn-group">
                      <button type="button" className="btn btn-primary btn-sm" disabled={relocating} onClick={() => setRelocate(null)}>그대로 두기</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={relocating} onClick={applyRelocate}>
                        {relocating ? "바꾸는 중..." : "그래도 바꾸기"}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="btn-group">
                    <button type="button" className="btn btn-primary btn-sm" disabled={relocating} onClick={applyRelocate}>
                      {relocating ? "바꾸는 중..." : `${relocate.count}개 경로 바꾸기`}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={relocating} onClick={() => setRelocate(null)}>그대로 두기</button>
                  </div>
                )}
              </div>
            </div>
          )}
          <label className="field"><span><input type="checkbox" checked={registrationOpen} onChange={e => setRegistrationOpen(e.target.checked)} /> 새 회원가입 허용</span><span className="field-hint">꺼도 기존 계정은 계속 로그인할 수 있습니다.</span></label>
        </div>

        <div className="card-footer">
          <button type="submit" className="btn btn-primary" disabled={saving || !loaded}>
            {saving ? <span className="spinner" /> : <Icon name="checkCircle" size={16} />}
            {saving ? "저장 중..." : "설정 저장"}
          </button>
        </div>
      </form>}

      <SystemStatus />
      <DiscoveryConnection />
      <LibraryTools />
      <RecoveryTools />
      <LocalImportTools />
    </div>
  );
}
