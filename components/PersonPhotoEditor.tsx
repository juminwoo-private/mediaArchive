"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";

/** 인물 페이지의 프로필 사진 바꾸기·지우기 (관리자) */
export default function PersonPhotoEditor({ personId, hasPhoto }: { personId: string; hasPhoto: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const send = async (init: RequestInit, done: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/persons/${personId}/image`, init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "사진을 바꾸지 못했습니다");
      toast(done, "success");
      router.refresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : "사진을 바꾸지 못했습니다", "error");
    } finally {
      setBusy(false);
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    const body = new FormData();
    body.append("image", file);
    send({ method: "POST", body }, "프로필 사진을 바꿨습니다");
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div className="person-photo-editor">
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id="person-photo" onChange={e => upload(e.target.files?.[0])} disabled={busy} />
      <label htmlFor="person-photo" className={`btn btn-secondary btn-sm${busy ? " is-disabled" : ""}`} aria-disabled={busy}>
        <Icon name="image" size={15} />
        {hasPhoto ? "사진 바꾸기" : "프로필 사진 올리기"}
      </label>
      {hasPhoto && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => send({ method: "DELETE" }, "프로필 사진을 지웠습니다")} disabled={busy}>
          <Icon name="trash" size={15} />
          사진 지우기
        </button>
      )}
    </div>
  );
}
