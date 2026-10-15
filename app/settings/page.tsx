"use client";

import { useState, useEffect } from "react";
import Icon from "@/components/Icon";
import LibraryTools from "@/components/LibraryTools";
import DiscoveryConnection from "@/components/DiscoveryConnection";

type SaveMessage = { type: "success" | "error"; text: string };

export default function SettingsPage() {
  const [downloadPath, setDownloadPath] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SaveMessage | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then(res => res.json())
      .then(data => {
        if (data.DOWNLOAD_PATH) setDownloadPath(data.DOWNLOAD_PATH);
      })
      .catch(console.error)
      .finally(() => setLoaded(true));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ DOWNLOAD_PATH: downloadPath })
      });
      if (res.ok) {
        setMessage({ type: "success", text: "설정을 저장했습니다." });
      } else {
        setMessage({ type: "error", text: "설정 저장에 실패했습니다." });
      }
    } catch {
      setMessage({ type: "error", text: "설정을 저장하는 중 오류가 발생했습니다." });
    } finally {
      setSaving(false);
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

      <form className="card" onSubmit={e => { e.preventDefault(); handleSave(); }}>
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
              영상을 저장할 폴더의 절대 경로를 입력하세요 (예: <code>D:\Videos\Archive</code>).
              비워 두면 기본 경로(<code>public/media</code>)를 사용합니다.
            </p>
          </div>

          {message && (
            <div className={`alert alert-${message.type}`} role={message.type === "error" ? "alert" : "status"}>
              <Icon name={message.type === "success" ? "checkCircle" : "alertCircle"} size={18} />
              <div className="alert-body">{message.text}</div>
            </div>
          )}
        </div>

        <div className="card-footer">
          <button type="submit" className="btn btn-primary" disabled={saving || !loaded}>
            {saving ? <span className="spinner" /> : <Icon name="checkCircle" size={16} />}
            {saving ? "저장 중..." : "설정 저장"}
          </button>
        </div>
      </form>

      <DiscoveryConnection />
      <LibraryTools />
    </div>
  );
}
