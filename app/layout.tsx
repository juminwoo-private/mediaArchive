import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./archive-experience.css";
import "../components/cinema.css";
import ArchiveExperience from "@/components/ArchiveExperience";
import "./photocard-motion.css";
import "./ui-theme.css";
import "./command-palette.css";
import "./mz-experience.css";
import "./compact-playback.css";
import "./compact-home.css";
import Link from "next/link";
import Providers from "./providers";
import Nav from "@/components/Nav";
import { BrandTitle } from "@/components/ThemeStudio";
import ScrollToTopButton from "@/components/ScrollToTopButton";
import PwaInstallPrompt from "@/components/PwaInstallPrompt";
import { themeBootScript } from "@/lib/ui-theme";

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
  themeColor: "#f7f3ec",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" data-scroll-behavior="smooth" className={pretendard.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeBootScript() }} /></head>
      <body>
        <Providers>
          <a href="#main" className="skip-link">본문으로 건너뛰기</a>
          <div className="container">
            <header className="header">
              <Link href="/" className="brand-link" aria-label="미디어 아카이브 홈">
                {/* 바인더 고리에 끼운 포토카드 모양 */}
                <span className="brand-logo-icon" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                    <rect x="6.5" y="3" width="14" height="18" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
                    <rect x="10" y="6.5" width="7" height="6.5" rx="1" fill="currentColor" opacity="0.45" />
                    <path d="M10 16.5h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    <circle cx="6.5" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.6" />
                    <circle cx="6.5" cy="16" r="2.2" stroke="currentColor" strokeWidth="1.6" />
                  </svg>
                </span>
                <BrandTitle />
              </Link>
              <Nav />
            </header>
            <main id="main">{children}</main>
          </div>
          <ArchiveExperience />
          <ScrollToTopButton />
          <PwaInstallPrompt />
        </Providers>
      </body>
    </html>
  );
}
