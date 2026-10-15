"use client";

import { useState } from "react";
import Icon from "@/components/Icon";

interface SaveMediaAsProps {
  mediaId: string;
  title: string;
  filePath: string;
}

type SaveFilePicker = (options: { suggestedName: string }) => Promise<{
  createWritable: () => Promise<WritableStream>;
}>;

export default function SaveMediaAs({ mediaId, title, filePath }: SaveMediaAsProps) {
  const extension = filePath.match(/\.[^./\\]+$/)?.[0] || "";
  const [filename, setFilename] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const getSuggestedName = () => {
    const base = filename.trim() || title || "video";
    return extension && base.toLowerCase().endsWith(extension.toLowerCase())
      ? base
      : `${base}${extension}`;
  };

  const handleSaveAs = async () => {
    setError("");
    const url = new URL("/api/stream", window.location.origin);
    url.searchParams.set("id", mediaId);
    url.searchParams.set("type", "video");
    url.searchParams.set("download", "1");
    url.searchParams.set("filename", filename.trim() || title);

    const pickerWindow = window as Window & { showSaveFilePicker?: SaveFilePicker };
    const showSaveFilePicker = pickerWindow.showSaveFilePicker;
    if (!showSaveFilePicker) {
      const link = document.createElement("a");
      link.href = url.toString();
      link.download = getSuggestedName();
      document.body.append(link);
      link.click();
      link.remove();
      return;
    }

    setSaving(true);
    try {
      const handle = await pickerWindow.showSaveFilePicker!({ suggestedName: getSuggestedName() });
      const response = await fetch(url);
      if (!response.ok || !response.body) {
        throw new Error(`파일을 가져오지 못했습니다. (${response.status})`);
      }
      await response.body.pipeTo(await handle.createWritable());
    } catch (err: unknown) {
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message || "파일 저장에 실패했습니다.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="save-as">
      <label htmlFor={`save-name-${mediaId}`} className="field-label">파일명</label>
      <div className="save-as-row">
        <div className="input-group">
          <Icon name="file" size={16} className="input-icon" />
          <input
            id={`save-name-${mediaId}`}
            className="input-field"
            value={filename}
            onChange={event => setFilename(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") handleSaveAs(); }}
            disabled={saving}
            aria-label="저장할 파일 이름"
          />
          {extension && <span className="input-suffix">{extension}</span>}
        </div>
        <button type="button" className="btn btn-secondary" onClick={handleSaveAs} disabled={saving}>
          {saving ? <span className="spinner" /> : <Icon name="download" size={16} />}
          {saving ? "저장 중..." : "다른 이름으로 저장"}
        </button>
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  );
}
