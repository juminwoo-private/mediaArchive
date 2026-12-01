import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { displayTitle, formatDuration, formatStampDate } from "@/lib/format-media";
import { featuredMusic } from "@/lib/featured-caption";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cachedFonts: { regular?: ArrayBuffer; bold?: ArrayBuffer } | null = null;

function readFontBuffer(fileName: "Pretendard-Regular.woff" | "Pretendard-Bold.woff"): ArrayBuffer | undefined {
  try {
    const file = fs.readFileSync(path.join(process.cwd(), "node_modules", "pretendard", "dist", "web", "static", "woff", fileName));
    return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  } catch {
    return undefined;
  }
}

function getLocalFonts() {
  cachedFonts ??= {
    regular: readFontBuffer("Pretendard-Regular.woff"),
    bold: readFontBuffer("Pretendard-Bold.woff"),
  };
  const fonts: { name: string; data: ArrayBuffer; weight: 400 | 700; style: "normal" }[] = [];
  if (cachedFonts.regular) fonts.push({ name: "Pretendard", data: cachedFonts.regular, weight: 400, style: "normal" });
  if (cachedFonts.bold) fonts.push({ name: "Pretendard", data: cachedFonts.bold, weight: 700, style: "normal" });
  return fonts;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  // 공개 공유 미리보기는 항상 비로그인(공개) 기준만 허용해 시크릿·삭제 영상을 절대 노출하지 않는다.
  const media = await prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(null) },
    select: {
      id: true,
      title: true,
      memo: true,
      recordedAt: true,
      durationSec: true,
      person: { select: { name: true } },
    },
  });
  if (!media) return new Response("Not found", { status: 404 });

  const tParam = request.nextUrl.searchParams.get("t");
  const rawParsedSec = tParam && /^\d+$/.test(tParam) ? Number(tParam) : null;
  const parsedSec = rawParsedSec !== null && Number.isFinite(rawParsedSec) ? Math.min(86_400, rawParsedSec) : null;
  const clampedSec = parsedSec !== null && media.durationSec && media.durationSec > 0
    ? Math.min(Math.floor(media.durationSec), parsedSec)
    : parsedSec;
  const timeLabel = clampedSec !== null ? formatDuration(clampedSec) : "FULL STAGE";
  const songTitle = featuredMusic(media.title, media.memo).song || displayTitle(media.title);
  const artist = media.person?.name || "MEDIA ARCHIVE";
  const stampDate = formatStampDate(media.recordedAt);
  const fonts = getLocalFonts();

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          padding: "42px",
          background: "linear-gradient(135deg, #12101a 0%, #241529 58%, #5b1b38 100%)",
          color: "#f8f5f2",
          fontFamily: fonts.length ? "Pretendard, sans-serif" : "sans-serif",
        }}
      >
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            borderRadius: "28px",
            border: "2px solid rgba(255, 255, 255, 0.18)",
            background: "rgba(18, 17, 25, 0.78)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              padding: "44px 48px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              <span
                style={{
                  padding: "8px 16px",
                  borderRadius: "999px",
                  background: "#e03a62",
                  color: "#ffffff",
                  fontSize: "20px",
                  fontWeight: 700,
                }}
              >
                SCENE TICKET
              </span>
              {clampedSec !== null && (
                <span style={{ fontSize: "22px", color: "#ffd4e0", fontWeight: 700 }}>
                  {timeLabel} KILLING PART
                </span>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div style={{ fontSize: "30px", color: "#d7cfe0", fontWeight: 700 }}>
                {artist}
              </div>
              <div
                style={{
                  fontSize: "54px",
                  fontWeight: 700,
                  lineHeight: 1.18,
                  color: "#ffffff",
                }}
              >
                {songTitle.length > 36 ? `${songTitle.slice(0, 35)}…` : songTitle}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "22px", color: "#b6aec2" }}>
              <span>MEDIA ARCHIVE</span>
              <span>{stampDate ? `REC ${stampDate}` : "STAGE ARCHIVE"}</span>
            </div>
          </div>

          <div
            style={{
              width: "310px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "14px",
              borderLeft: "3px dashed rgba(255, 255, 255, 0.24)",
              background: "rgba(0, 0, 0, 0.28)",
              padding: "32px",
            }}
          >
            <div
              style={{
                width: "84px",
                height: "84px",
                borderRadius: "999px",
                background: "#e03a62",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "36px",
                color: "#ffffff",
              }}
            >
              ▶
            </div>
            <div style={{ fontSize: "34px", fontWeight: 700, color: "#ffffff" }}>{timeLabel}</div>
            <div style={{ fontSize: "20px", color: "#d7cfe0" }}>지금 장면 바로 보기</div>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      ...(fonts.length ? { fonts } : {}),
      headers: {
        "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
      },
    },
  );
}
