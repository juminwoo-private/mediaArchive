"use client";

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import Icon from "@/components/Icon";
import { notifyPwaSaveSuccess } from "@/lib/pwa-install";

interface FavoriteButtonProps {
  mediaId: string;
  initialFavorite: boolean;
  /** card: 썸네일 위 원형 버튼 / button: 재생 화면의 일반 버튼 */
  variant?: "card" | "button";
  refreshOnSuccess?: boolean;
  addRef?: Ref<{ add: () => boolean }>;
}

/** 즐겨찾기 켜기/끄기 — 누르면 바로 바뀌고, 저장에 실패하면 되돌린다. 로그인 사용자에게만 보인다 */
export default function FavoriteButton({ mediaId, initialFavorite, variant = "button", refreshOnSuccess = true, addRef }: FavoriteButtonProps) {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const [favorite, setFavorite] = useState(initialFavorite);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  // 즐겨찾기로 바꾼 순간에만 하트가 튀는 효과
  const [pop, setPop] = useState(false);
  // 같은 영상 버튼이 한 화면에 여럿(추천 배너·가로 줄·목록)일 수 있어, 새로고침된 서버 값으로 맞춘다
  const [syncedInitial, setSyncedInitial] = useState(initialFavorite);
  if (initialFavorite !== syncedInitial) {
    setSyncedInitial(initialFavorite);
    setFavorite(initialFavorite);
  }

  const save = async (next: boolean, addOnly = false) => {
    if (!session || inFlight.current) return;
    inFlight.current = true;
    setFavorite(next);
    setPop(next);
    setPending(true);
    try {
      const res = await fetch(`/api/favorites/${mediaId}`, { method: addOnly ? "PUT" : "POST" });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setFavorite(data.favorite);
      if (data.favorite) notifyPwaSaveSuccess();
      toast(data.favorite ? "즐겨찾기에 추가했습니다." : "즐겨찾기에서 뺐습니다.", "success",
        data.favorite ? undefined : { label: "실행 취소", run: () => void save(true, true) });
      // "즐겨찾기만 보기" 목록 등 서버에서 계산한 화면을 최신 상태로 (쇼츠 피드처럼 재셔플되면 안 되는 화면은 생략)
      if (refreshOnSuccess) router.refresh();
    } catch {
      setFavorite(!next);
      toast("즐겨찾기를 변경하지 못했습니다.", "error");
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  useImperativeHandle(addRef, () => ({
    add: () => {
      if (!session) return false;
      if (!favorite) void save(true, true);
      return true;
    },
  }));
  if (!session) return null;
  const toggle = () => void save(!favorite);

  const label = favorite ? "즐겨찾기 해제" : "즐겨찾기";
  const icon = <Icon name="heart" size={15} fill={favorite ? "currentColor" : "none"} />;
  const stateClass = `${favorite ? " is-active" : ""}${pop ? " is-pop" : ""}`;
  const endPop = () => setPop(false);

  if (variant === "card") {
    return (
      <button
        type="button"
        className={`glass-icon-btn media-card-fav${stateClass}`}
        onClick={toggle}
        onAnimationEnd={endPop}
        disabled={pending}
        aria-pressed={favorite}
        aria-label={label}
        title={label}
      >
        {icon}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`btn btn-secondary btn-sm fav-btn${stateClass}`}
      onClick={toggle}
      onAnimationEnd={endPop}
      disabled={pending}
      aria-pressed={favorite}
    >
      {icon}
      {favorite ? "즐겨찾기됨" : "즐겨찾기"}
    </button>
  );
}
