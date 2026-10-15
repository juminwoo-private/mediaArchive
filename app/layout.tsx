import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import Link from "next/link";
import Providers from "./providers";
import Nav from "@/components/Nav";

// Pretendard(OFL-1.1) 가변 폰트를 빌드에 포함 — 오프라인·포터블 환경에서도 동일한 서체로 보인다.
const pretendard = localFont({
  src: "../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2",
  weight: "45 920",
  display: "swap",
  variable: "--font-pretendard",
});

export const metadata: Metadata = {
  title: {
    default: "Media Archive",
    template: "%s · Media Archive",
  },
  description: "인물과 주제로 원하는 영상을 찾고, 즐겨찾기·재생목록·이어보기로 좋아하는 순간을 다시 만나세요.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#101413",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className={pretendard.variable}>
      <body>
        <Providers>
          <a href="#main" className="skip-link">본문으로 건너뛰기</a>
          <div className="container">
            <header className="header">
              <Link href="/" className="brand-link" aria-label="Media Archive 홈">
                <span className="brand-logo-icon" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                    <rect x="4" y="3" width="16" height="18" rx="3" stroke="currentColor" strokeWidth="1.5" />
                    <path d="m10 8 6 4-6 4V8Z" fill="currentColor" />
                    <path d="M1 7v10M23 7v10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </span>
                <span className="brand-name">
                  Media<span className="brand-accent">Archive</span>
                </span>
              </Link>
              <Nav />
            </header>
            <main id="main">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}
