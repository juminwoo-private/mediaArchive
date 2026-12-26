"use client";

import { useState } from "react";
import Icon from "@/components/Icon";
import { formatFileSize } from "@/lib/format-file-size";
import { formatResolution } from "@/lib/format-media";

interface SaveMediaAsProps {
  mediaId: string;
  title: string;
  filePath: string;
  fileSize?: number | null;
  height?: number | null;
  /** 720p 사본 크기 (사본이 없으면 null) */
  lowQualitySize?: number | null;
  /** 480p 사본 크기. 필요할 때만 만들므로 있을 때만 줄을 보인다 */
  low480Size?: number | null;
}

type SaveFilePicker = (options: { suggestedName: string }) => Promise<{
  createWritable: () => Promise<WritableStream>;
}>;

type Quality = "720" | "480" | "original";

/** 기기에 저장: 720p·480p 사본 또는 원본을 고른다. 휴대폰에 받아 두면 데이터 없이 다시 볼 수 있다 */
export default function SaveMediaAs({ mediaId, title, filePath, fileSize = null, height = null, lowQualitySize = null, low480Size = null }: SaveMediaAsProps) {
  // 원본이 720p 이하면 720p를 따로 고를 까닭이 없다
  const offersLow = !height || height > 720;
  const lowReady = lowQualitySize !== null;
  const [quality, setQuality] = useState<Quality>(offersLow && lowReady ? "720" : "original");
  const effectiveQuality: Quality =
    quality === "720" && (!offersLow || !lowReady) ? "original"
      : quality === "480" && (!offersLow || low480Size === null) ? "original"
        : quality;
  const [filename, setFilename] = useState(title);
  const [renaming, setRenaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const low = effectiveQuality !== "original";
  const extension = low ? ".mp4" : filePath.match(/\.[^./\\]+$/)?.[0] || "";
  const originalLabel = height ? `원본 (${formatResolution(height)})` : "원본";
  const selectedLabel = low ? `${effectiveQuality}p` : offersLow ? "원본" : "영상";
  const selectedSize = effectiveQuality === "720" ? lowQualitySize : effectiveQuality === "480" ? low480Size : fileSize;

  const getBaseName = () => {
    const base = filename.trim() || title || "video";
    // 이름을 바꾸지 않았으면 720p·480p 파일인 것이 이름에 보이게 한다
    return low && base === title ? `${base} (${effectiveQuality}p)` : base;
  };

  const getSuggestedName = () => {
    const base = getBaseName();
    return extension && base.toLowerCase().endsWith(extension.toLowerCase())
      ? base
      : `${base}${extension}`;
  };

  const handleSaveAs = async () => {
    setError("");
    const url = new URL("/api/stream", window.location.origin);
    url.searchParams.set("id", mediaId);
    url.searchParams.set("type", "video");
    if (low) url.searchParams.set("q", effectiveQuality);
    url.searchParams.set("download", "1");
    url.searchParams.set("filename", getBaseName());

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

  const option = (value: Quality, label: string, hint: string, size: number | null, disabled = false) => (
    <label className={`save-as-option${effectiveQuality === value ? " is-selected" : ""}${disabled ? " is-disabled" : ""}`}>
      <input type="radio" name={`save-quality-${mediaId}`} value={value} checked={effectiveQuality === value} disabled={disabled || saving}
        onChange={() => setQuality(value)} />
      <span className="save-as-option-text"><strong>{label}</strong><small>{hint}</small></span>
      <span className="save-as-size">{size !== null ? formatFileSize(size) : "—"}</span>
    </label>
  );

  return (
    <div className="save-as">
      <p className="field-label">기기에 저장 · 저장해 두면 데이터 없이 다시 볼 수 있어요</p>
      {offersLow && (
        <div className="save-as-options" role="radiogroup" aria-label="저장할 화질">
          {option("720", "720p", lowReady ? "휴대폰으로 보기 충분" : "720p 사본이 아직 없어요", lowQualitySize, !lowReady)}
          {low480Size !== null && option("480", "480p", "용량 가장 작게", low480Size)}
          {option("original", originalLabel, "화질 그대로", fileSize)}
        </div>
      )}
      <button type="button" className="btn btn-primary save-as-submit" onClick={handleSaveAs} disabled={saving}>
        {saving ? <span className="spinner" /> : <Icon name="download" size={16} />}
        {saving ? "저장 중..." : `${selectedLabel} 저장${selectedSize ? ` (${formatFileSize(selectedSize)})` : ""}`}
      </button>
      <button type="button" className="save-as-rename" aria-expanded={renaming} aria-controls={`save-name-${mediaId}`}
        onClick={() => setRenaming(open => !open)}>
        파일 이름 바꾸기
      </button>
      {renaming && (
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
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  );
}
