import os from "node:os";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

/** LAN 주소를 자동 감지하고, 시작 시 네트워크가 없어도 명시한 호스트를 허용한다. */
function detectAllowedDevOrigins(): string[] {
  const host = os.hostname().trim().toLowerCase();
  const interfaceIps = Object.values(os.networkInterfaces())
    .flat()
    .filter((entry): entry is os.NetworkInterfaceInfo => Boolean(entry && !entry.internal && entry.family === "IPv4"))
    .map(entry => entry.address);
  const extra = (process.env.MEDIA_ARCHIVE_ALLOWED_DEV_ORIGINS ?? "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(value => /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(value));

  return [...new Set([
    "tying-darkening-leggings.ngrok-free.dev",
    ...(host ? [host] : []),
    ...interfaceIps,
    ...extra,
  ])];
}

const nextConfig: NextConfig = {
  devIndicators: false,
  // 개발 서버의 디스크 캐시는 정리 없이 쌓이고(한 달 31GB), 낡은 주소 목록으로 있는 API를 404로 만든 적이 있어 끈다.
  experimental: { turbopackFileSystemCacheForDev: false },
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
    "/*": [
      "./node_modules/next/dist/compiled/next-server/app-route-turbo.runtime.prod.js",
      // NFT discovers sharp's native module but misses its adjacent Windows libvips DLLs.
      "./node_modules/@img/sharp-win32-x64/lib/**/*",
    ],
    "/api/media/*/lyrics-sync": ["./scripts/align-lyrics.py"],
    "/api/media/*/og-ticket": [
      "./node_modules/pretendard/dist/web/static/woff/Pretendard-Regular.woff",
      "./node_modules/pretendard/dist/web/static/woff/Pretendard-Bold.woff",
    ],
  },
  // Next.js reads this allowlist at startup. Use the environment for stable remote hosts.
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
      {
        // 외부 썸네일로 넘겨 줄 때는 Referer를 뺀다: Bilibili가 Referer가 붙은 요청을 403으로 막는다 (lib/media-url.ts)
        source: "/api/stream",
        has: [{ type: "query", key: "type", value: "(?:trash-)?thumb" }],
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD) return { ...nextConfig, output: "standalone" };
  return nextConfig;
}
