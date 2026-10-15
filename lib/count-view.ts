"use client";

/** 조회수 +1. 같은 탭 세션에서 같은 영상은 한 번만 센다 (재생 화면·쇼츠 공용) */
export function countView(mediaId: string) {
  const key = `viewed_${mediaId}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {}
  fetch(`/api/media/${mediaId}/view`, { method: "POST" }).catch(() => {});
}
