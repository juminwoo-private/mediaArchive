import type { Metadata } from "next";

// 클라이언트 페이지는 metadata를 내보낼 수 없어 라우트 레이아웃에서 탭 제목만 지정
export const metadata: Metadata = { title: "새 영상 저장" };

export default function AddLayout({ children }: { children: React.ReactNode }) {
  return children;
}
