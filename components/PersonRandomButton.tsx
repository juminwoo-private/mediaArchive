"use client";

import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";

/** 인물 페이지 상단의 랜덤 재생 버튼 */
export default function PersonRandomButton({
  mediaIds,
  listQuery,
}: {
  mediaIds: string[];
  listQuery: string;
}) {
  const router = useRouter();
  if (mediaIds.length === 0) return null;

  const handleRandom = () => {
    const pick = mediaIds[Math.floor(Math.random() * mediaIds.length)];
    router.push(`/play/${encodeURIComponent(pick)}${listQuery}`);
  };

  return (
    <button type="button" className="btn btn-secondary btn-sm person-random-btn" onClick={handleRandom}>
      <Icon name="shuffle" size={15} />
      랜덤 재생
    </button>
  );
}
