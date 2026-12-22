import { loadCanvasFonts } from "@/lib/canvas-fonts";
import { musicShows, type ShowId } from "@/lib/person-collection-shared";
import type { StageCollectionSummary, StageShowSummary } from "@/lib/stage-guide";

export type StageCollectionReportTheme = "light" | "dark";

export interface StageCollectionReportPalette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  ink: string;
  muted: string;
  accent: string;
  accentSoft: string;
  accentInk: string;
}

export const STAGE_REPORT_PALETTES: Record<StageCollectionReportTheme, StageCollectionReportPalette> = {
  light: {
    background: "#f7f3ec",
    surface: "#ffffff",
    surfaceAlt: "#f3eee6",
    border: "#e3dacd",
    ink: "#24212a",
    muted: "#5d5664",
    accent: "#c42d52",
    accentSoft: "#fde6ec",
    accentInk: "#ffffff",
  },
  dark: {
    background: "#13121b",
    surface: "#1e1c2a",
    surfaceAlt: "#282537",
    border: "#38344b",
    ink: "#f6f3f8",
    muted: "#b9b2c4",
    accent: "#f26b8a",
    accentSoft: "#3a2233",
    accentInk: "#13121b",
  },
};

export interface StageCollectionReportData {
  artistName: string;
  songLabel: string;
  periodLabel: string;
  generatedDate: string;
  coverUrl: string | null;
  summary: {
    owned: number;
    missing: number;
    queued: number;
    confirmed: number;
    rate: number | null;
    byShow: StageShowSummary[];
  };
}

export interface BuildStageCollectionReportInput {
  artistName: string;
  song?: string | null;
  from?: string | null;
  to?: string | null;
  generatedDate: string;
  coverUrl?: unknown;
  summary: StageCollectionSummary;
}

/** 동일 출처의 안전한 상대 URL(`/api/...`, `/media/...`)만 허용하고 외부 URL이나 파일 경로는 제거한다. */
export function sanitizeReportCoverUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/[\s\x00-\x1f\\]/u.test(trimmed)) return null;
  return trimmed;
}

export function formatReportPeriodLabel(from?: string | null, to?: string | null): string {
  const cleanFrom = from?.trim() || "";
  const cleanTo = to?.trim() || "";
  if (!cleanFrom && !cleanTo) return "전체 기간";
  return `${cleanFrom ? cleanFrom.replaceAll("-", ".") : "처음"} ~ ${cleanTo ? cleanTo.replaceAll("-", ".") : "오늘"}`;
}

export function buildStageCollectionReport(input: BuildStageCollectionReportInput): StageCollectionReportData {
  const songLabel = input.song?.trim() || "전체 곡";
  const periodLabel = formatReportPeriodLabel(input.from, input.to);
  const byShow = input.summary.byShow
    .filter(item => item.confirmed > 0)
    .slice(0, 6)
    .map(item => ({
      show: item.show,
      owned: item.owned,
      missing: item.missing,
      queued: item.queued,
      confirmed: item.confirmed,
      rate: item.rate,
    }));

  return {
    artistName: input.artistName.trim() || "아티스트",
    songLabel,
    periodLabel,
    generatedDate: input.generatedDate,
    coverUrl: sanitizeReportCoverUrl(input.coverUrl),
    summary: {
      owned: input.summary.owned,
      missing: input.summary.missing,
      queued: input.summary.queued,
      confirmed: input.summary.confirmed,
      rate: input.summary.rate,
      byShow,
    },
  };
}

export function truncateTextByWidth(
  value: string,
  maxWidth: number,
  measure: (text: string) => number,
): string {
  if (measure(value) <= maxWidth) return value;
  const chars = Array.from(value);
  while (chars.length > 0) {
    chars.pop();
    const candidate = `${chars.join("")}…`;
    if (measure(candidate) <= maxWidth) return candidate;
  }
  return "…";
}

function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  baseSize: number,
  minSize: number,
  fontFamily: string,
  weight = "bold",
) {
  let size = baseSize;
  ctx.font = `${weight} ${size}px ${fontFamily}`;
  if (ctx.measureText(text).width > maxWidth) {
    size = Math.max(minSize, Math.floor((maxWidth / ctx.measureText(text).width) * baseSize));
    ctx.font = `${weight} ${size}px ${fontFamily}`;
  }
  return truncateTextByWidth(text, maxWidth, candidate => ctx.measureText(candidate).width);
}

function loadSafePhoto(src: string, signal: AbortSignal) {
  return new Promise<HTMLImageElement | null>(resolve => {
    const safeSrc = sanitizeReportCoverUrl(src);
    if (!safeSrc || signal.aborted) return resolve(null);
    if (new URL(safeSrc, location.href).origin !== location.origin) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    const finish = (loaded: HTMLImageElement | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      img.onload = img.onerror = null;
      if (!loaded) img.removeAttribute("src");
      resolve(loaded);
    };
    const onAbort = () => finish(null);
    const timer = setTimeout(onAbort, 3000);
    signal.addEventListener("abort", onAbort);
    img.onload = () => finish(img);
    img.onerror = onAbort;
    img.src = safeSrc;
  });
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 카드에 늘 들어가는 글자. 통계 화면을 열 때 바로 그리므로 필요한 글꼴 조각만 받는 데 쓴다 */
const FIXED_LABELS = "대상 곡 · 확인된 무대 수집률 % 보유 / 확인 무대 없음 전체 건 미보유 대기 중 방송별 보유 현황 표시할 방송별 수집 내역이 없습니다. 확인된 공식 방송 무대 기준 · MEDIA ARCHIVE STAGE COLLECTION REPORT …()0123456789";

export async function renderStageCollectionCard(
  report: StageCollectionReportData,
  options: { theme: StageCollectionReportTheme; usePhoto: boolean; signal: AbortSignal },
): Promise<Blob> {
  const palette = STAGE_REPORT_PALETTES[options.theme];
  const photo = options.usePhoto && report.coverUrl ? await loadSafePhoto(report.coverUrl, options.signal) : null;
  await loadCanvasFonts(JSON.stringify(report) + Object.values(musicShows).join("") + FIXED_LABELS);
  options.signal.throwIfAborted();

  const canvas = document.createElement("canvas");
  const w = (canvas.width = 1080);
  const h = (canvas.height = 1350);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  const sans = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", Arial, sans-serif';
  const mono = 'Consolas, "Courier New", monospace';

  // 배경
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, w, h);

  // 메인 카드 프레임
  const margin = 64;
  const cardW = w - margin * 2;
  const cardH = h - margin * 2;
  ctx.fillStyle = palette.surface;
  drawRoundedRect(ctx, margin, margin, cardW, cardH, 36);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = palette.border;
  ctx.stroke();

  const innerX = margin + 56;
  const innerW = cardW - 112;

  // 상단 뱃지 & 기간
  ctx.fillStyle = palette.accentSoft;
  drawRoundedRect(ctx, innerX, margin + 52, 340, 44, 22);
  ctx.fill();
  ctx.font = `700 20px ${mono}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = "left";
  ctx.fillText("STAGE COLLECTION REPORT", innerX + 20, margin + 81);

  ctx.textAlign = "right";
  ctx.fillStyle = palette.muted;
  const periodFitted = fitCanvasText(ctx, report.periodLabel, 440, 24, 18, sans, "600");
  ctx.fillText(periodFitted, innerX + innerW, margin + 82);

  // 가수 대표 이미지 + 가수명 / 곡
  const headerY = margin + 132;
  const thumbSize = 160;
  ctx.save();
  drawRoundedRect(ctx, innerX, headerY, thumbSize, thumbSize, 28);
  ctx.clip();
  ctx.fillStyle = palette.surfaceAlt;
  ctx.fillRect(innerX, headerY, thumbSize, thumbSize);
  if (photo && photo.naturalWidth >= 48 && photo.naturalHeight >= 48) {
    const scale = Math.max(thumbSize / photo.naturalWidth, thumbSize / photo.naturalHeight);
    const dw = photo.naturalWidth * scale;
    const dh = photo.naturalHeight * scale;
    ctx.drawImage(photo, innerX + (thumbSize - dw) / 2, headerY + (thumbSize - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = palette.accentSoft;
    ctx.fillRect(innerX, headerY, thumbSize, thumbSize);
    ctx.fillStyle = palette.accent;
    ctx.font = `800 68px ${sans}`;
    ctx.textAlign = "center";
    ctx.fillText(report.artistName.charAt(0) || "M", innerX + thumbSize / 2, headerY + 104);
  }
  ctx.restore();

  const textX = innerX + thumbSize + 36;
  const textMaxW = innerW - thumbSize - 36;
  ctx.textAlign = "left";
  ctx.fillStyle = palette.ink;
  const artistText = fitCanvasText(ctx, report.artistName, textMaxW, 56, 32, sans, "800");
  ctx.fillText(artistText, textX, headerY + 72);

  ctx.fillStyle = palette.muted;
  const songText = fitCanvasText(ctx, `대상 곡 · ${report.songLabel}`, textMaxW, 30, 20, sans, "600");
  ctx.fillText(songText, textX, headerY + 124);

  // 수집률 박스
  const rateBoxY = headerY + thumbSize + 44;
  ctx.fillStyle = palette.surfaceAlt;
  drawRoundedRect(ctx, innerX, rateBoxY, innerW, 210, 28);
  ctx.fill();

  ctx.textAlign = "left";
  ctx.fillStyle = palette.muted;
  ctx.font = `700 24px ${sans}`;
  ctx.fillText("확인된 무대 수집률", innerX + 36, rateBoxY + 54);

  ctx.fillStyle = palette.accent;
  if (report.summary.confirmed > 0 && report.summary.rate !== null) {
    ctx.font = `800 84px ${sans}`;
    ctx.fillText(`${report.summary.rate}%`, innerX + 36, rateBoxY + 144);
    ctx.textAlign = "right";
    ctx.fillStyle = palette.ink;
    ctx.font = `700 32px ${sans}`;
    ctx.fillText(`보유 ${report.summary.owned} / 확인 ${report.summary.confirmed}`, innerX + innerW - 36, rateBoxY + 132);
  } else {
    ctx.font = `800 48px ${sans}`;
    ctx.fillText("확인된 무대 없음", innerX + 36, rateBoxY + 134);
  }

  // 진행 막대
  const barX = innerX + 36;
  const barY = rateBoxY + 168;
  const barW = innerW - 72;
  ctx.fillStyle = palette.border;
  drawRoundedRect(ctx, barX, barY, barW, 14, 7);
  ctx.fill();
  if (report.summary.rate !== null && report.summary.rate > 0) {
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, barX, barY, Math.max(14, Math.round((barW * report.summary.rate) / 100)), 14, 7);
    ctx.fill();
  }

  // 요약 메트릭 4칸
  const statsY = rateBoxY + 240;
  const metrics = [
    ["보유 무대", `${report.summary.owned}건`],
    ["확인 전체", `${report.summary.confirmed}건`],
    ["미보유", `${report.summary.missing}건`],
    ["대기 중", `${report.summary.queued}건`],
  ];
  const gap = 18;
  const tileW = (innerW - gap * 3) / 4;
  metrics.forEach(([label, val], index) => {
    const tx = innerX + index * (tileW + gap);
    ctx.fillStyle = palette.surfaceAlt;
    drawRoundedRect(ctx, tx, statsY, tileW, 128, 22);
    ctx.fill();
    ctx.textAlign = "left";
    ctx.fillStyle = palette.muted;
    ctx.font = `600 21px ${sans}`;
    ctx.fillText(label, tx + 22, statsY + 46);
    ctx.fillStyle = palette.ink;
    ctx.font = `800 36px ${sans}`;
    ctx.fillText(val, tx + 22, statsY + 98);
  });

  // 방송별 보유 현황
  const showStartY = statsY + 164;
  ctx.textAlign = "left";
  ctx.fillStyle = palette.ink;
  ctx.font = `700 26px ${sans}`;
  ctx.fillText("방송별 보유 현황", innerX, showStartY);

  if (report.summary.byShow.length === 0) {
    ctx.fillStyle = palette.muted;
    ctx.font = `500 24px ${sans}`;
    ctx.fillText("표시할 방송별 수집 내역이 없습니다.", innerX, showStartY + 56);
  } else {
    report.summary.byShow.forEach((item, index) => {
      const rowY = showStartY + 28 + index * 56;
      ctx.fillStyle = index % 2 === 0 ? palette.surfaceAlt : palette.surface;
      drawRoundedRect(ctx, innerX, rowY, innerW, 46, 12);
      ctx.fill();

      ctx.textAlign = "left";
      ctx.fillStyle = palette.ink;
      ctx.font = `600 23px ${sans}`;
      const showTitle = fitCanvasText(ctx, musicShows[item.show as ShowId] ?? item.show, 420, 23, 18, sans, "600");
      ctx.fillText(showTitle, innerX + 20, rowY + 31);

      ctx.textAlign = "right";
      ctx.fillStyle = palette.accent;
      ctx.font = `700 23px ${sans}`;
      const detailText = `${item.owned} / ${item.confirmed} (${item.rate ?? 0}%)`;
      ctx.fillText(detailText, innerX + innerW - 20, rowY + 31);
    });
  }

  // 하단 (개인 계정명/NAS 경로 절대 미포함)
  const footerY = margin + cardH - 42;
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, footerY - 34);
  ctx.lineTo(innerX + innerW, footerY - 34);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.fillStyle = palette.muted;
  ctx.font = `600 20px ${sans}`;
  ctx.fillText("확인된 공식 방송 무대 기준 · MEDIA ARCHIVE", innerX, footerY);

  ctx.textAlign = "right";
  ctx.font = `600 20px ${mono}`;
  ctx.fillText(report.generatedDate, innerX + innerW, footerY);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("이미지 생성에 실패했습니다."));
    }, "image/png");
  });
}
