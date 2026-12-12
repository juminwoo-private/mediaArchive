"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import ConvertToLinkConfirm from "@/components/ConvertToLinkConfirm";
import PersonOptions from "@/components/PersonOptions";
import TagSuggestions from "@/components/TagSuggestions";
import { useToast } from "@/components/Toast";
import { useTrashUndo } from "@/lib/use-trash-undo";
import { useTaxonomy } from "@/lib/use-taxonomy";
import { refreshDownloads } from "@/lib/use-downloads";
import { QUALITY_OPTIONS } from "@/lib/media-form";
import { useSession } from "@/app/providers";
import { useClearPersistentPlayer } from "@/components/PersistentPlayer";
import { formatFileSize } from "@/lib/format-file-size";

type Mode = "idle" | "tags" | "person" | "playlist" | "redownload" | "convertToLink" | "delete" | "hide" | "unhide";

interface BulkActionBarProps {
  selectedIds: string[];
  /** 현재 목록의 영상 전체를 선택 */
  onSelectAll: () => void;
  onClearSelection: () => void;
  /** 선택 모드 끝내기 */
  onExit: () => void;
}

/** 여러 개 선택 모드의 하단 작업 막대: 분류·재생목록·숨김·다시 받기·삭제 */
export default function BulkActionBar({ selectedIds, onSelectAll, onClearSelection, onExit }: BulkActionBarProps) {
  const router = useRouter();
  const toast = useToast();
  const toastTrash = useTrashUndo();
  const session = useSession();
  const clearPersistentPlayer = useClearPersistentPlayer();
  const { persons, tagNames } = useTaxonomy({ withImages: true });
  const [mode, setMode] = useState<Mode>("idle");
  const [value, setValue] = useState("");
  const [playlists, setPlaylists] = useState<{ id: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const count = selectedIds.length;
  const closeMode = useCallback(() => setMode("idle"), []);

  // 재생목록 선택으로 바꿀 때 내 재생목록을 불러온다
  useEffect(() => {
    if (mode !== "playlist" || playlists) return;
    fetch("/api/playlists")
      .then(res => (res.ok ? res.json() : { playlists: [] }))
      .then(data => setPlaylists(data.playlists))
      .catch(() => setPlaylists([]));
  }, [mode, playlists]);

  // Esc 키로 열려 있는 하위 작업 폼 닫기
  useEffect(() => {
    if (mode === "idle") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && !busy) setMode("idle");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, busy]);

  const open = (next: Mode) => {
    setMode(prev => (prev === next ? "idle" : next));
    setValue("");
  };

  const run = async (action: string, actionValue: string, doneMessage: (applied: number, extra?: { freedBytes?: number }) => string, skippedReason = "권한이 없거나 이미 있는") => {
    setBusy(true);
    const restorePlayer = action === "convertToLink" ? clearPersistentPlayer?.(selectedIds) : undefined;
    try {
      if (restorePlayer) await new Promise(resolve => setTimeout(resolve, 120));
      const res = await fetch("/api/media/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds, action, value: actionValue }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || "작업을 완료하지 못했습니다. 다시 시도해 주세요.");
      restorePlayer?.(data.convertedIds);
      const skippedNote = data.skipped > 0 ? ` (${skippedReason} ${data.skipped}개 제외)` : "";
      const cleanupNote = data.remainingFiles ? ` 로컬 파일 ${data.remainingFiles}개는 디스크에 남았습니다.` : "";
      // 링크 전환에서 원본을 확인하지 못한 영상 등 건너뛴 이유 하나를 함께 보여 준다
      const reasonNote = data.firstError ? ` 예: ${data.firstError}` : "";
      const message = doneMessage(data.applied, data) + skippedNote + cleanupNote + reasonNote;
      if (action === "delete" && data.trashed?.length) toastTrash(message, data.trashed);
      else toast(message, cleanupNote || reasonNote ? "info" : "success");
      setMode("idle");
      if (["delete", "hide", "unhide", "convertToLink"].includes(action)) onClearSelection();
      if (["hide", "unhide"].includes(action) && data.applied > 0) {
        try { localStorage.setItem("media-privacy-change", String(Date.now())); } catch { /* 저장소를 사용할 수 없어도 현재 목록은 새로고침한다. */ }
        window.dispatchEvent(new Event("media-privacy-change"));
      }
      if (action === "redownload") refreshDownloads();
      router.refresh();
    } catch (err) {
      restorePlayer?.();
      toast((err as Error).message || "작업을 완료하지 못했습니다.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bulk-bar" role="region" aria-label="선택한 영상 작업">
      <div className="bulk-bar-row">
        <span className="bulk-count" aria-live="polite">
          <strong>{count}</strong>개 선택
        </span>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onSelectAll}>전체 선택</button>
        {count > 0 && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onClearSelection}>선택 해제</button>}
        <span className="bulk-spacer" />
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => open("tags")} disabled={!count || busy} aria-pressed={mode === "tags"}>
          <Icon name="tag" size={15} />태그 추가
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => open("person")} disabled={!count || busy} aria-pressed={mode === "person"}>
          <Icon name="user" size={15} />인물 지정
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => open("playlist")} disabled={!count || busy} aria-pressed={mode === "playlist"}>
          <Icon name="listPlus" size={15} />재생목록
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => open("hide")} disabled={!count || busy} aria-pressed={mode === "hide"}>
          <Icon name="eyeOff" size={15} />숨기기
        </button>
        {session?.secretMode && <button type="button" className="btn btn-secondary btn-sm" onClick={() => open("unhide")} disabled={!count || busy} aria-pressed={mode === "unhide"}>
          <Icon name="eye" size={15} />숨기기 해제
        </button>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { open("redownload"); setValue("best"); }} disabled={!count || busy} aria-pressed={mode === "redownload"}>
          <Icon name="download" size={15} />다시 받기
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => open("convertToLink")} disabled={!count || busy} aria-pressed={mode === "convertToLink"}>
          <Icon name="link" size={15} />링크로 전환
        </button>
        <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => open("delete")} disabled={!count || busy} aria-pressed={mode === "delete"}>
          <Icon name="trash" size={15} />삭제
        </button>
        <button type="button" className="icon-btn icon-btn-sm" disabled={busy} onClick={onExit} aria-label="선택 모드 끝내기" title="선택 모드 끝내기">
          <Icon name="x" size={16} />
        </button>
      </div>

      {(mode === "hide" || mode === "unhide") && <div className="bulk-bar-form" role="group" aria-label={mode === "hide" ? "선택 영상 숨기기 확인" : "선택 영상 숨기기 해제 확인"}>
        <span>{mode === "hide" ? `선택한 ${count}개 영상을 숨깁니다. 숨긴 영상은 일반 목록에서 사라지고 시크릿 모드에서 등록자·관리자만 볼 수 있습니다.` : `선택한 ${count}개 영상의 숨기기를 해제해 일반 목록에도 표시합니다.`}</span>
        <button type="button" className="btn btn-primary btn-sm" disabled={!count || busy} onClick={() => run(mode, "", n => mode === "hide" ? `${n}개 영상을 숨겼습니다. 시크릿 모드에서 확인할 수 있습니다.` : `${n}개 영상의 숨기기를 해제했습니다.`, "변경할 수 없거나 이미 같은 상태인")}>
          {busy ? <><span className="spinner" />변경 중…</> : mode === "hide" ? "선택 영상 숨기기" : "숨기기 해제 적용"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode("idle")}>취소</button>
      </div>}

      {mode === "tags" && (
        <form className="bulk-bar-form" onSubmit={e => { e.preventDefault(); run("addTags", value, n => `${n}개 영상에 태그를 추가했습니다.`); }}>
          <div className="bulk-bar-field">
            <input className="input-field" placeholder="추가할 태그 (쉼표로 구분)" value={value} onChange={e => setValue(e.target.value)} autoFocus aria-label="추가할 태그" />
            <TagSuggestions value={value} onChange={setValue} tags={tagNames} />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !value.trim()}>적용</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode("idle")}>취소</button>
        </form>
      )}

      {mode === "person" && (
        <form className="bulk-bar-form" onSubmit={e => { e.preventDefault(); run("setPerson", value, n => value.trim() ? `${n}개 영상의 인물을 지정했습니다.` : `${n}개 영상의 인물 지정을 해제했습니다.`); }}>
          <div className="bulk-bar-field">
            <PersonOptions placeholder="인물 이름 (비우면 인물 지정 해제)" value={value} onChange={setValue} persons={persons} autoFocus aria-label="인물 이름" />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>적용</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode("idle")}>취소</button>
        </form>
      )}

      {mode === "playlist" && (
        <form className="bulk-bar-form" onSubmit={e => { e.preventDefault(); if (value) run("addToPlaylist", value, n => `재생목록에 ${n}개 영상을 추가했습니다.`); }}>
          <div className="bulk-bar-field">
            {playlists === null ? (
              <span className="field-hint"><span className="spinner" /> 재생목록을 불러오는 중...</span>
            ) : playlists.length === 0 ? (
              <span className="field-hint">재생목록이 없습니다. 재생목록 화면에서 먼저 만들어 주세요.</span>
            ) : (
              <select className="input-field" value={value} onChange={e => setValue(e.target.value)} aria-label="추가할 재생목록" autoFocus>
                <option value="">재생목록 선택</option>
                {playlists.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !value}>추가</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode("idle")}>취소</button>
        </form>
      )}

      {mode === "redownload" && (
        <form className="bulk-bar-form" onSubmit={e => { e.preventDefault(); run("redownload", value, n => `${n}개를 다시 받기 대기열에 넣었습니다.`, "원본 주소가 없거나 이미 대기 중인"); }}>
          <div className="bulk-bar-field">
            <select className="input-field" value={value} onChange={e => setValue(e.target.value)} aria-label="다시 받을 화질" autoFocus>
              {QUALITY_OPTIONS.filter(o => o.value !== "audio").map(o => <option key={o.value} value={o.value}>{o.label} · {o.description}</option>)}
            </select>
            <span className="field-hint">원본 주소에서 다시 받아 파일을 바꿉니다. 제목·인물·태그·메모는 그대로입니다.</span>
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>대기열에 넣기</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode("idle")}>취소</button>
        </form>
      )}

      {/* 되돌릴 수 없는 파일 삭제라 줄 안 확인 대신 정말 진행할지 묻는 창을 띄운다 */}
      {mode === "convertToLink" && (
        <ConvertToLinkConfirm
          count={count}
          busy={busy}
          onClose={closeMode}
          onConfirm={() => void run(
            "convertToLink",
            "",
            (n, extra) => `${n}개 영상을 링크 재생으로 전환했습니다.${extra?.freedBytes ? ` (${formatFileSize(extra.freedBytes)} 확보)` : ""}`,
            "전환 불가·이미 링크 전용",
          )}
        />
      )}

      {mode === "delete" && (
        <div className="bulk-bar-form danger-confirm" role="alert">
          <span>선택한 영상 {count}개를 휴지통으로 옮깁니다. 파일은 보존하며 설정에서 복원할 수 있습니다.</span>
          <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => run("delete", "", n => `${n}개 영상을 휴지통으로 이동했습니다.`)}>
            {busy ? <span className="spinner" /> : <Icon name="trash" size={15} />}삭제
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode("idle")}>취소</button>
        </div>
      )}
    </div>
  );
}
