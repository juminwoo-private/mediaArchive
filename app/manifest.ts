import type { MetadataRoute } from "next";

// 휴대폰·PC 홈 화면에 앱처럼 설치할 수 있도록 (아이콘: public/icon-192.png, icon-512.png)
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Media Archive",
    short_name: "Media Archive",
    description: "좋아하는 영상을 저장하고 인물·태그로 분류해 언제든 다시 보는 개인 미디어 보관함",
    start_url: "/",
    display: "standalone",
    background_color: "#07090e",
    theme_color: "#07090e",
    lang: "ko",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcuts: [
      { name: "쇼츠", url: "/shorts" },
      { name: "영상 추가", url: "/add" },
    ],
  };
}
