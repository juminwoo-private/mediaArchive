"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { loginHref } from "@/lib/login-return";
import { notifyPwaSaveSuccess } from "@/lib/pwa-install";

export default function ShareWatchLaterAction({
  mediaId,
  token,
  startSec,
  initialSaved,
  registrationOpen,
  autoSaveLater = false,
}: {
  mediaId: string;
  token: string;
  startSec: number;
  initialSaved: boolean;
  registrationOpen: boolean;
  autoSaveLater?: boolean;
}) {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const [saved, setSaved] = useState(initialSaved);
  const [pending, setPending] = useState(false);
  const autoRanRef = useRef(false);

  const returnPath = `/s/${encodeURIComponent(token)}${startSec > 0 ? `?t=${startSec}&saveLater=1` : "?saveLater=1"}`;
  const loginUrl = loginHref(returnPath);

  useEffect(() => {
    if (!autoSaveLater || !session || autoRanRef.current) return;
    autoRanRef.current = true;
    // URL에서 saveLater=1을 즉시 제거해 새로고침 시 중복 요청을 방지한다.
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete("saveLater");
      window.history.replaceState(null, "", nextUrl.pathname + nextUrl.search + nextUrl.hash);
    } catch { /* ignore */ }

    if (saved) return;
    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setPending(true);
        return fetch(`/api/watch-later/${encodeURIComponent(mediaId)}`, { method: "PUT" });
      })
      .then(res => {
        if (!res) return;
        if (!res.ok) throw new Error();
        if (!active) return;
        setSaved(true);
        notifyPwaSaveSuccess();
        toast("나중에 볼 목록에 담았습니다.", "success");
        router.refresh();
      })
      .catch(() => {
        if (active) toast("나중에 볼 목록에 저장하지 못했습니다.", "error");
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => { active = false; };
  }, [autoSaveLater, mediaId, router, saved, session, toast]);

  async function toggleSave() {
    if (!session || pending) return;
    const next = !saved;
    setPending(true);
    setSaved(next);
    try {
      const res = await fetch(`/api/watch-later/${encodeURIComponent(mediaId)}`, {
        method: next ? "PUT" : "DELETE",
      });
      if (!res.ok) throw new Error();
      if (next) notifyPwaSaveSuccess();
      toast(next ? "나중에 볼 목록에 담았습니다." : "나중에 볼 목록에서 뺐습니다.", "success");
      router.refresh();
    } catch {
      setSaved(!next);
      toast("나중에 볼 목록을 변경하지 못했습니다.", "error");
    } finally {
      setPending(false);
    }
  }

  if (session === undefined) {
    return (
      <button type="button" className="btn btn-secondary" disabled>
        <Icon name="bookmark" size={16} />
        확인 중…
      </button>
    );
  }

  if (!session) {
    return (
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
        <Link href={loginUrl} className="btn btn-primary">
          <Icon name="bookmark" size={16} />
          로그인하고 나중에 보기
        </Link>
        {registrationOpen && (
          <Link href="/register" className="btn btn-secondary">
            회원가입
          </Link>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`btn ${saved ? "btn-primary" : "btn-secondary"}`}
      disabled={pending}
      aria-pressed={saved}
      onClick={() => void toggleSave()}
    >
      <Icon name="bookmark" size={16} fill={saved ? "currentColor" : "none"} />
      {saved ? "나중에 볼 목록에 담김" : "나중에 보기"}
    </button>
  );
}
