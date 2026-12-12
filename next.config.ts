import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

const nextConfig: NextConfig = {
  devIndicators: false,
  images: {
    remotePatterns: [1, 2, 3, 4, 5].map(server => ({
      protocol: "https" as const,
      hostname: `is${server}-ssl.mzstatic.com`,
      port: "",
      pathname: "/image/thumb/**",
      search: "",
    })),
  },
  // Runtime filesystem scans must not bundle non-runtime workspace assets.
  outputFileTracingExcludes: {
    "*": [
      "./local-voice-studio/**/*",
      "./dist/**/*",
      "./tests/**/*",
      "./docs/**/*",
      "./app/**/*",
      "./components/**/*",
      "./lib/**/*",
      "./public/media/**/*",
      "./prisma/*.db*",
      "./tsconfig.tsbuildinfo",
      "./package-lock.json",
      "./yt-dlp.exe",
    ],
  },
  // Next 16's Turbopack standalone trace misses the App Route runtime.
  // Without it, API routes fail on PCs without the source node_modules.
  outputFileTracingIncludes: {
    "/*": ["./node_modules/next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"],
    "/api/media/*/lyrics-sync": ["./scripts/align-lyrics.py"],
    "/api/media/*/og-ticket": [
      "./node_modules/pretendard/dist/web/static/woff/Pretendard-Regular.woff",
      "./node_modules/pretendard/dist/web/static/woff/Pretendard-Bold.woff",
    ],
  },
  // 개발 서버(next dev)를 localhost 밖에서 열 때 허용할 주소: ngrok 무료 주소, Tailscale(이 PC 이름·주소)
  allowedDevOrigins: ["tying-darkening-leggings.ngrok-free.dev", "sfc-202205-007", "*.ts.net", "100.112.236.117"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD) return { ...nextConfig, output: "standalone" };
  return nextConfig;
}
