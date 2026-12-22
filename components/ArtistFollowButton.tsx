"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";

export default function ArtistFollowButton({ personId, following, returnTo }: {
  personId: string;
  following: boolean | null;
  returnTo: string;
}) {
  const [active, setActive] = useState(Boolean(following));
  const [pending, setPending] = useState(false);
  const toast = useToast();
  const router = useRouter();

  if (following === null) return <Link className="btn btn-secondary artist-follow-button"
    href={`/login?${new URLSearchParams({ artist: returnTo })}`}>
    <Icon name="bell" size={16} /><span><span className="hide-mobile">로그인하고 </span>관심<span className="hide-mobile"> 가수 등록</span></span>
  </Link>;

  async function toggle() {
    setPending(true);
    try {
      const response = await fetch(`/api/persons/${encodeURIComponent(personId)}/follow`, {
        method: active ? "DELETE" : "PUT",
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      setActive(result.following);
      toast(result.following ? "관심 가수로 등록했습니다." : "관심 가수에서 해제했습니다.", "success");
      router.refresh();
    } catch {
      toast("관심 가수를 변경하지 못했습니다. 다시 시도해 주세요.", "error");
    } finally {
      setPending(false);
    }
  }

  return <button type="button" className={`btn artist-follow-button ${active ? "btn-primary" : "btn-secondary"}`}
    onClick={toggle} disabled={pending} aria-pressed={active}>
    <Icon name={active ? "check" : "bell"} size={16} /><span>관심<span className="hide-mobile"> 가수</span></span>
  </button>;
}
