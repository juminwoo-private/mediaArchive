"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/app/providers";
import { useToast, undoAction } from "@/components/Toast";
import Icon from "@/components/Icon";

/** 카드 썸네일 위 "다 봄" 켜기/끄기 — 누르면 바로 바뀌고, 저장에 실패하면 되돌린다. 로그인 사용자에게만 보인다 */
export default function WatchedButton({ mediaId, initialWatched }: { mediaId: string; initialWatched: boolean }) {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const [watched, setWatched] = useState(initialWatched);
  const [pending, setPending] = useState(false);
  // 같은 영상 카드가 한 화면에 여럿(가로 줄·목록)일 수 있어, 새로고침된 서버 값으로 맞춘다
  const [syncedInitial, setSyncedInitial] = useState(initialWatched);
  if (initialWatched !== syncedInitial) {
    setSyncedInitial(initialWatched);
    setWatched(initialWatched);
  }

  if (!session) return null;

  const toggle = async () => {
    const next = !watched;
    setWatched(next);
    setPending(true);
    try {
      // 안 본 영상으로 되돌리면 재생 위치 기록도 지운다
      const res = await fetch(`/api/progress/${mediaId}`, { method: next ? "PUT" : "DELETE" });
      if (!res.ok) throw new Error();
      const { undo } = await res.json();
      toast(next ? "다 본 영상으로 표시했습니다." : "안 본 영상으로 표시했습니다.", "success",
        undoAction(toast, undo, () => { setWatched(!next); router.refresh(); }));
      // 시청 상태 필터·이어서 보기·가로 줄을 최신 상태로
      router.refresh();
    } catch {
      setWatched(!next);
      toast("시청 상태를 바꾸지 못했습니다.", "error");
    } finally {
      setPending(false);
    }
  };

  const label = watched ? "안 본 영상으로 표시" : "다 본 영상으로 표시";
  return (
    <button
      type="button"
      className={`glass-icon-btn media-card-watched${watched ? " is-active" : ""}`}
      onClick={toggle}
      disabled={pending}
      aria-pressed={watched}
      aria-label={label}
      title={label}
    >
      <Icon name="check" size={15} strokeWidth={2.5} />
      {watched && <span>다 봄</span>}
    </button>
  );
}
