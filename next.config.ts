import os from "node:os";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

/** 현재 PC의 LAN/Tailscale IPv4 주소와 호스트명을 자동 수집해 개발 서버 허용 목록을 만든다 */
function detectAllowedDevOrigins(): string[] {
  const host = os.hostname().trim();
  const interfaceIps = Object.values(os.networkInterfaces())
    .flat()
    .filter((entry): entry is os.NetworkInterfaceInfo => Boolean(entry && !entry.internal && entry.family === "IPv4"))
    .map(entry => entry.address);
  const extra = (process.env.MEDIA_ARCHIVE_ALLOWED_DEV_ORIGINS ?? "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  return [...new Set([
    "tying-darkening-leggings.ngrok-free.dev",
    "*.ts.net",
    ...(host ? [host, host.toLowerCase()] : []),
    ...interfaceIps,
    ...extra,
  ])];
}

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
  // 개발 서버(next dev)를 localhost 밖에서 열 때 허용할 주소: ngrok 무료 주소, Tailscale 및 현재 PC IP·호스트명 자동 감지
  allowedDevOrigins: detectAllowedDevOrigins(),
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
