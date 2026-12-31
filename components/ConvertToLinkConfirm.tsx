"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "@/components/Icon";
import { formatFileSize } from "@/lib/format-file-size";
import { useSharedStorage } from "@/lib/use-shared-storage";
import { useReturnFocus } from "@/lib/popup-focus";

interface ConvertToLinkConfirmProps {
  /** 전환할 영상 수 (여러 개 선택일 때 문구에 쓴다) */
  count: number;
  /** 한 개일 때 지울 파일 크기 */
  fileSize?: number | null;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * "파일 삭제 후 링크로 전환" 확인 창. 되돌릴 수 없는 삭제라서 정말 진행할지 묻고,
 * "영구 삭제를 이해했습니다"에 체크해야 실행 버튼이 켜진다. 한 개(재생 화면)와 여러 개(일괄 작업)가 같이 쓴다
 */
export default function ConvertToLinkConfirm({ count, fileSize, busy, onConfirm, onClose }: ConvertToLinkConfirmProps) {
  const [agreed, setAgreed] = useState(false);
  const titleId = useId();
  // 다른 PC의 서버와 저장 폴더를 같이 쓰는 중이면 파일을 지우지 않으므로 삭제 동의 없이 전환한다
  const keepFiles = useSharedStorage();
  // 열리면 닫기 버튼에 포커스를 두고, 닫히면 연 버튼으로 돌려준다
  useReturnFocus(true);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [busy, onClose]);

  const target = count > 1 ? `선택한 영상 ${count}개의` : "이 영상의";
  const size = count === 1 && fileSize ? ` (${formatFileSize(fileSize)})` : "";

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal convert-confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-header">
          <h2 id={titleId} className="modal-title">{keepFiles ? "링크로 전환할까요?" : "정말 영상 파일을 삭제하고 링크로 전환할까요?"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label="닫기" title="닫기" autoFocus>
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body convert-confirm-body">
          {keepFiles ? <p>
            NAS를 다른 PC의 서버와 같이 쓰는 중이라 {target} PC 영상 파일{size}과 720p 사본·미리보기·자동 자막은 <strong>지우지 않고 남깁니다</strong>.
            다른 서버에서는 계속 파일로 볼 수 있고, 이 서버에서만 원본 링크로 재생합니다. 저장 공간은 늘어나지 않습니다.
          </p> : <p>
            {target} PC 영상 파일{size}과 720p 사본·미리보기·자동 자막이 <strong>영구 삭제</strong>되며 되돌릴 수 없습니다.
            직접 등록한 자막 파일은 그대로 둡니다.
          </p>}
          <p className="convert-confirm-note">
            {keepFiles ? "전환하기" : "지우기"} 전에 원본 링크가 지금 재생되는지 확인하고, 원본이 삭제·비공개면 그 영상은 전환하지 않습니다.
            댓글·즐겨찾기·챕터·가사·재생목록·조회수는 유지되고, 원본이 남아 있는 동안은 <strong>파일로 소장</strong>으로 다시 받을 수 있습니다.
          </p>
          {!keepFiles && <label className="convert-confirm-check">
            <input type="checkbox" checked={agreed} disabled={busy} onChange={e => setAgreed(e.target.checked)} />
            <span>파일이 영구 삭제되는 것을 이해했습니다</span>
          </label>}
          <div className="convert-confirm-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>취소</button>
            <button type="button" className={keepFiles ? "btn btn-primary" : "btn btn-danger"} onClick={onConfirm} disabled={busy || (!keepFiles && !agreed)}>
              {busy ? <span className="spinner" /> : <Icon name={keepFiles ? "link" : "trash"} size={16} />}
              {busy ? "원본 확인·전환 중..." : keepFiles ? "링크로 전환" : "파일 삭제 후 링크로 전환"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
