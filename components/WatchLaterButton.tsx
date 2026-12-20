"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/app/providers";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { notifyPwaSaveSuccess } from "@/lib/pwa-install";
import styles from "./WatchShelf.module.css";

export default function WatchLaterButton({ mediaId, initialSaved, card = false }: {
  mediaId: string;
  initialSaved: boolean;
  card?: boolean;
}) {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(initialSaved);
  const [source, setSource] = useState(initialSaved);
  if (source !== initialSaved) {
    setSource(initialSaved);
    setSaved(initialSaved);
  }
  if (!session) return null;

  const save = async (next: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setSaved(next);
    try {
      const response = await fetch(`/api/watch-later/${encodeURIComponent(mediaId)}`, { method: next ? "PUT" : "DELETE" });
      if (!response.ok) throw new Error();
      if (next) notifyPwaSaveSuccess();
      toast(next ? "나중에 볼 목록에 담았습니다." : "나중에 볼 목록에서 뺐습니다.", "success");
      router.refresh();
    } catch {
      setSaved(!next);
      toast("나중에 볼 목록을 변경하지 못했습니다.", "error");
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  const label = saved ? "나중에 볼 목록에서 빼기" : "나중에 볼 목록에 담기";
  return (
    <button type="button"
      className={card ? `glass-icon-btn media-card-later ${styles.cardSave}` : "btn btn-secondary btn-sm"}
      disabled={pending} onClick={() => void save(!saved)} aria-pressed={saved} aria-label={label} title={label}>
      <Icon name="bookmark" size={15} fill={saved ? "currentColor" : "none"} />
      {!card && (saved ? "나중에 볼 목록에 담김" : "나중에 볼")}
    </button>
  );
}
