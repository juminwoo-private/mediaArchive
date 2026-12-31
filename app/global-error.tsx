"use client"; // 앱 전체가 멈춘 오류(머리글·레이아웃까지 실패)일 때 Next 기본 영어 화면 대신 보이는 화면

import { useEffect } from "react";
import { reloadForChunkError } from "@/lib/chunk-reload";

// 화면 조각(CSS)을 못 받아 생긴 오류일 수 있으므로 스타일 파일에 기대지 않고 바로 적는다
const page: React.CSSProperties = {
  margin: 0,
  minHeight: "100vh",
  display: "grid",
  placeItems: "center",
  padding: 24,
  background: "#f7f7f5",
  color: "#1f2328",
  fontFamily: "Pretendard, system-ui, -apple-system, 'Segoe UI', sans-serif",
  textAlign: "center",
};
const button: React.CSSProperties = {
  font: "inherit",
  fontWeight: 600,
  padding: "10px 18px",
  borderRadius: 10,
  border: "1px solid #1f2328",
  background: "#1f2328",
  color: "#fff",
  cursor: "pointer",
};

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
    reloadForChunkError(error);
  }, [error]);

  return (
    <html lang="ko">
      <body style={page}>
        <main role="alert">
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>화면을 불러오지 못했습니다</h1>
          <p style={{ margin: "0 0 20px", color: "#57606a" }}>
            연결이 잠깐 끊겼거나 서버가 새로 시작됐을 수 있습니다. 새로 고치면 대부분 다시 열립니다.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
            <button type="button" style={button} onClick={() => window.location.reload()}>새로 고침</button>
            {/* 화면 안 이동(Link)은 이미 실패한 조각을 다시 쓰므로 일부러 페이지를 새로 여는 링크를 쓴다 */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ ...button, background: "#fff", color: "#1f2328", textDecoration: "none" }}>홈으로</a>
          </div>
        </main>
      </body>
    </html>
  );
}
