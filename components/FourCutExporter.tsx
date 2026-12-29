"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { loadCanvasFonts } from "@/lib/canvas-fonts";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { featuredMusic } from "@/lib/featured-caption";
import { useUiTheme } from "@/lib/use-ui-theme";
import { playTactileSound } from "@/lib/tactile-sound";
import {
  deleteFourCutDraft,
  loadFourCutDraft,
  saveFourCutDraft,
  type FourCutDraft,
  type FourCutFrameStyle,
} from "@/lib/four-cut-drafts";
import styles from "./FourCutExporter.module.css";

interface CapturedShot {
  id: number;
  dataUrl: string;
  timeSec: number;
}

interface DecoSticker {
  id: number;
  text: string;
  nx: number;
  ny: number;
  size: number;
  rot: number;
}

type FrameStyle = FourCutFrameStyle;

const FRAMES: { id: FrameStyle; label: string; desc: string }[] = [
  { id: "cherry", label: "체리 네컷", desc: "따뜻한 크림 + 최애 컬러" },
  { id: "y2k", label: "Y2K 크롬", desc: "실버 도트 + 디지캠 무드" },
  { id: "film", label: "35mm 필름", desc: "블랙 스프로킷 필름" },
  { id: "toploader", label: "포카 탑로더", desc: "1장 또는 여러 장 다꾸" },
];

function getFrameBranding(frame: FrameStyle, isSingle: boolean): {
  title: string;
  badge: string;
  datePrefix: string;
  footer: string;
} {
  if (isSingle) {
    return {
      title: "♡ 최애포카",
      badge: "POCA",
      datePrefix: "",
      footer: "✦ MY BIAS POCA · 나만의 포토카드",
    };
  }
  switch (frame) {
    case "y2k":
      return {
        title: "✦ Y2K 네컷",
        badge: "4CUT.zip",
        datePrefix: "",
        footer: "★ DIGICAM 4CUT · MY PHOTO BOOTH",
      };
    case "film":
      return {
        title: "● 필름네컷",
        badge: "35mm 4CUT",
        datePrefix: "REC ",
        footer: "35MM PHOTO BOOTH · INSTANT 4CUT",
      };
    case "toploader":
      return {
        title: "♡ 다꾸네컷",
        badge: "4CUT",
        datePrefix: "",
        footer: "✦ DECO 4CUT · 나만의 포토부스",
      };
    case "cherry":
    default:
      return {
        title: "♥ 최애네컷",
        badge: "4CUT",
        datePrefix: "",
        footer: "♥ SNAP YOUR BIAS · 오늘의 최애네컷",
      };
  }
}

const STICKER_PALETTE = ["🎀", "✦", "♥", "🍒", "🦋", "👑", "💿", "♫", "MY BIAS", "TODAY"];
// 창을 옮겨도 다시 잡을 수 있게 남겨 두는 최소 크기 (머리줄 높이·가로 폭)
const KEEP_VISIBLE_PX = 64;

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end).trimEnd()}…`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, end).trimEnd()}…`;
}

function drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx = 0, sy = 0, sw = img.width, sh = img.height;
  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("장면 이미지를 불러오지 못했어요."));
    img.src = src;
  });
}

/** 재생 중인 영상에서 1~4장 장면을 찍어 드래그 다꾸 스티커와 함께 오프라인 PNG로 저장하는 스튜디오 */
export default function FourCutExporter({
  mediaId,
  videoRef,
  title,
  artist,
}: {
  mediaId: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  title: string;
  artist?: string;
}) {
  const toast = useToast();
  const { theme } = useUiTheme();
  const [open, setOpen] = useState(false);
  const [captureOnly, setCaptureOnly] = useState(false);
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [frame, setFrame] = useState<FrameStyle>("cherry");
  const [caption, setCaption] = useState(() => {
    const song = featuredMusic(title).song || displayTitle(title);
    return [artist, song].filter(Boolean).join(" · ").slice(0, 32);
  });
  const [showTime, setShowTime] = useState(true);
  const [showStickers, setShowStickers] = useState(true);
  const [decoStickers, setDecoStickers] = useState<DecoSticker[]>([
    { id: 1, text: "🎀", nx: 0.16, ny: 0.12, size: 32, rot: -12 },
    { id: 2, text: "✦", nx: 0.84, ny: 0.18, size: 28, rot: 10 },
  ]);
  const [selectedStickerId, setSelectedStickerId] = useState<number | null>(1);
  const [draftReady, setDraftReady] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [stageWidth, setStageWidth] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const imageCacheRef = useRef<Map<string, Promise<HTMLImageElement>>>(new Map());
  const revokeTimerRef = useRef<number | null>(null);
  const nextId = useRef(1);
  const nextStickerId = useRef(10);
  // 창 위치(가운데에서 옮긴 거리). 끄는 동안 다시 그리지 않도록 상태 대신 ref + style로 두고, 다시 열어도 그 자리에 둔다
  const windowOffsetRef = useRef({ x: 0, y: 0 });
  const windowDragRef = useRef<{ pointerId: number; startX: number; startY: number; base: { x: number; y: number } } | null>(null);

  // 머리줄이 늘 화면 안에 남도록 제한해서 창을 옮긴다 (모바일에서는 하단 시트 고정)
  const placeWindow = useCallback((x: number, y: number) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (window.innerWidth <= 760) {
      dialog.style.translate = "";
      return;
    }
    const rect = dialog.getBoundingClientRect();
    const left = rect.left - windowOffsetRef.current.x;
    const top = rect.top - windowOffsetRef.current.y;
    const nextX = Math.min(window.innerWidth - KEEP_VISIBLE_PX - left, Math.max(KEEP_VISIBLE_PX - rect.width - left, x));
    const nextY = Math.min(window.innerHeight - KEEP_VISIBLE_PX - top, Math.max(-top, y));
    windowOffsetRef.current = { x: nextX, y: nextY };
    dialog.style.translate = `${nextX}px ${nextY}px`;
  }, []);

  const startMoveWindow = (event: React.PointerEvent<HTMLDivElement>) => {
    if (window.innerWidth <= 760 || event.button !== 0 || (event.target as Element).closest("button, a, input")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    windowDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, base: { ...windowOffsetRef.current } };
  };
  const moveWindow = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = windowDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    placeWindow(drag.base.x + event.clientX - drag.startX, drag.base.y + event.clientY - drag.startY);
  };
  const endMoveWindow = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = windowDragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    windowDragRef.current = null;
  };

  useEffect(() => {
    if (!open) {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    }
  }, [open]);

  useEffect(() => () => {
    dragCleanupRef.current?.();
    if (revokeTimerRef.current !== null) window.clearTimeout(revokeTimerRef.current);
  }, []);

  const latestDraftRef = useRef<FourCutDraft | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  // 새로고침 후 다시 열어도 이어서 꾸밀 수 있도록 영상별 임시저장 작업을 복원한다
  useEffect(() => {
    let canceled = false;
    void loadFourCutDraft(mediaId).then(draft => {
      if (canceled) return;
      if (draft) {
        setShots(draft.shots);
        setFrame(draft.frame);
        setCaption(draft.caption);
        setShowTime(draft.showTime);
        setShowStickers(draft.showStickers);
        setDecoStickers(draft.decoStickers);
        nextId.current = Math.max(nextId.current, ...draft.shots.map(s => s.id + 1), 1);
        nextStickerId.current = Math.max(nextStickerId.current, ...draft.decoStickers.map(s => s.id + 1), 10);
        setSelectedStickerId(draft.decoStickers[0]?.id ?? null);
        setDraftSaved(true);
      }
      setDraftReady(true);
    });
    return () => {
      canceled = true;
    };
  }, [mediaId]);

  useEffect(() => {
    if (!draftReady) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (shots.length === 0) {
      latestDraftRef.current = null;
      void deleteFourCutDraft(mediaId).then(() => setDraftSaved(false));
      return;
    }
    const draft: FourCutDraft = {
      mediaId,
      shots,
      frame,
      caption,
      showTime,
      showStickers,
      decoStickers,
      updatedAt: Date.now(),
    };
    latestDraftRef.current = draft;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveFourCutDraft(draft).then(() => setDraftSaved(true));
    }, 250);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [draftReady, mediaId, shots, frame, caption, showTime, showStickers, decoStickers]);

  useEffect(() => {
    const flush = () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (latestDraftRef.current) {
        void saveFourCutDraft(latestDraftRef.current);
      }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const singlePhotocard = frame === "toploader" && shots.length === 1;
  const selectedSticker = decoStickers.find(s => s.id === selectedStickerId) ?? null;

  useEffect(() => {
    if (!open) return;
    const video = videoRef.current;
    if (!video) return;
    const sync = () => {
      setVideoTime(Number.isFinite(video.currentTime) ? video.currentTime : 0);
      setVideoPlaying(!video.paused && !video.ended);
    };
    const raf = window.requestAnimationFrame(sync);
    video.addEventListener("timeupdate", sync);
    video.addEventListener("seeked", sync);
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    return () => {
      window.cancelAnimationFrame(raf);
      video.removeEventListener("timeupdate", sync);
      video.removeEventListener("seeked", sync);
      video.removeEventListener("play", sync);
      video.removeEventListener("pause", sync);
    };
  }, [open, videoRef]);

  const seekBy = (deltaSec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
    video.currentTime = Math.max(0, Math.min(maxTime, video.currentTime + deltaSec));
  };

  const toggleVideoPlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  };

  const captureCurrentFrame = () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      toast("영상이 재생 가능한 상태가 된 뒤 찍어 주세요.", "info");
      return;
    }
    playTactileSound("shutter");
    const maxW = 960;
    const scale = Math.min(1, maxW / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
      const timeSec = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      setShots(prev => {
        const shot = { id: nextId.current++, dataUrl, timeSec };
        return prev.length >= 4 ? [...prev.slice(1), shot] : [...prev, shot];
      });
      toast(`장면 캡처 (${formatDuration(timeSec)})`, "success");
    } catch {
      toast("영상 프레임 캡처에 실패했습니다.", "error");
    }
  };

  const addSticker = (text: string) => {
    playTactileSound("pop");
    const id = nextStickerId.current++;
    const next: DecoSticker = {
      id,
      text,
      nx: 0.25 + ((id * 17) % 50) / 100,
      ny: 0.22 + ((id * 23) % 55) / 100,
      size: 32,
      rot: ((id * 13) % 28) - 14,
    };
    setShowStickers(true);
    setDecoStickers(prev => [...prev, next]);
    setSelectedStickerId(id);
  };

  const startDragSticker = (id: number, event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const pointerId = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(pointerId);
    } catch {}
    playTactileSound("pop");
    setSelectedStickerId(id);
    const stageEl = stageRef.current;
    if (!stageEl) return;
    dragCleanupRef.current?.();
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const rect = stageEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(0.06, Math.min(0.94, (ev.clientX - rect.left) / rect.width));
      const ny = Math.max(0.05, Math.min(0.95, (ev.clientY - rect.top) / rect.height));
      setDecoStickers(prev => prev.map(item => (item.id === id ? { ...item, nx, ny } : item)));
    };
    const cleanup = (ev?: PointerEvent) => {
      if (ev && ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };
    dragCleanupRef.current = () => cleanup();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const renderPoster = useCallback(async (
    targetCanvas: HTMLCanvasElement,
    exportScale = 1,
    stickersToDraw: readonly DecoSticker[] | null = null,
    isCancelled?: () => boolean,
  ) => {
    const isSingle = frame === "toploader" && shots.length === 1;
    const slotCount = shots.length > 0 ? shots.length : 4;
    const boxWBase = isSingle ? 644 : 524;
    const boxHBase = isSingle ? 820 : 276;
    const gapYBase = 18;
    const headerHBase = 80;
    const footerHBase = 128;
    const W = (isSingle ? 720 : 600) * exportScale;
    const H = (isSingle
      ? 1040
      : headerHBase + slotCount * boxHBase + (slotCount - 1) * gapYBase + footerHBase) * exportScale;

    targetCanvas.width = W;
    targetCanvas.height = H;
    const ctx = targetCanvas.getContext("2d");
    if (!ctx) return;

    await loadCanvasFonts();
    const activeDataUrls = new Set(shots.map(s => s.dataUrl));
    for (const key of imageCacheRef.current.keys()) {
      if (!activeDataUrls.has(key)) imageCacheRef.current.delete(key);
    }
    const loadedImages = await Promise.all(
      shots.map(shot => {
        let cached = imageCacheRef.current.get(shot.dataUrl);
        if (!cached) {
          cached = loadImage(shot.dataUrl);
          imageCacheRef.current.set(shot.dataUrl, cached);
        }
        return cached;
      }),
    );
    if (isCancelled?.()) return;

    const family = getComputedStyle(document.body).fontFamily || '"Malgun Gothic", sans-serif';
    const mono = `ui-monospace, Consolas, ${family}`;

    const palette = {
      cherry: { bg: "#fff8f2", ink: "#24212a", sub: "#6f6876", accent: theme.accentHex },
      y2k: { bg: "#dfe7f5", ink: "#162038", sub: "#4d6082", accent: "#2563eb" },
      film: { bg: "#14151a", ink: "#f4f5fa", sub: "#a2a8bc", accent: "#f59e0b" },
      toploader: { bg: "#fdf2f8", ink: "#2b1929", sub: "#855276", accent: theme.accentHex },
    }[frame];

    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, W, H);

    if (frame === "y2k") {
      ctx.fillStyle = "rgba(60, 95, 160, 0.14)";
      const step = 18 * exportScale;
      for (let y = step; y < H; y += step) {
        for (let x = step; x < W; x += step) ctx.fillRect(x, y, 2.2 * exportScale, 2.2 * exportScale);
      }
    } else if (frame === "film") {
      ctx.fillStyle = "#2b2e3b";
      const gap = 36 * exportScale;
      for (let y = 20 * exportScale; y < H - 20 * exportScale; y += gap) {
        ctx.fillRect(10 * exportScale, y, 14 * exportScale, 20 * exportScale);
        ctx.fillRect(W - 24 * exportScale, y, 14 * exportScale, 20 * exportScale);
      }
    } else if (frame === "toploader") {
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 6 * exportScale;
      drawRoundedRect(ctx, 16 * exportScale, 16 * exportScale, W - 32 * exportScale, H - 32 * exportScale, 24 * exportScale);
      ctx.stroke();
    }

    const padX = (frame === "film" ? 48 : 38) * exportScale;
    const branding = getFrameBranding(frame, isSingle);
    ctx.fillStyle = palette.accent;
    ctx.font = `800 ${21 * exportScale}px ${family}`;
    ctx.fillText(branding.title, padX, 53 * exportScale);

    ctx.save();
    const titleW = ctx.measureText(branding.title).width;
    ctx.font = `700 ${13 * exportScale}px ${mono}`;
    const badgePadX = 10 * exportScale;
    const pillW = ctx.measureText(branding.badge).width + badgePadX * 2;
    const pillH = 24 * exportScale;
    const pillX = padX + titleW + 10 * exportScale;
    const pillY = 33 * exportScale;
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = Math.max(1, 1.8 * exportScale);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(branding.badge, pillX + pillW / 2, pillY + pillH / 2 + 0.5 * exportScale);
    ctx.restore();

    const today = new Date();
    const dateStamp = `${String(today.getFullYear()).slice(-2)}.${String(today.getMonth() + 1).padStart(2, "0")}.${String(today.getDate()).padStart(2, "0")}`;
    ctx.fillStyle = palette.sub;
    ctx.font = `600 ${17 * exportScale}px ${mono}`;
    ctx.textAlign = "right";
    ctx.fillText(`${branding.datePrefix}${dateStamp}`, W - padX, 52 * exportScale);
    ctx.textAlign = "left";

    if (isSingle) {
      const boxW = W - padX * 2;
      const boxH = H - 220 * exportScale;
      const boxY = 82 * exportScale;
      ctx.save();
      drawRoundedRect(ctx, padX, boxY, boxW, boxH, 18 * exportScale);
      ctx.clip();
      drawCoverImage(ctx, loadedImages[0], padX, boxY, boxW, boxH);
      ctx.restore();

      if (showTime) {
        const label = formatDuration(shots[0].timeSec);
        ctx.fillStyle = "rgba(14, 15, 22, 0.72)";
        drawRoundedRect(ctx, W - padX - 110 * exportScale, boxY + boxH - 46 * exportScale, 96 * exportScale, 32 * exportScale, 8 * exportScale);
        ctx.fill();
        ctx.fillStyle = "#fde68a";
        ctx.font = `700 ${18 * exportScale}px ${mono}`;
        ctx.fillText(label, W - padX - 92 * exportScale, boxY + boxH - 24 * exportScale);
      }
    } else {
      const boxW = Math.min(W - padX * 2, boxWBase * exportScale);
      const boxH = boxHBase * exportScale;
      const gapY = gapYBase * exportScale;
      for (let i = 0; i < slotCount; i++) {
        const y = headerHBase * exportScale + i * (boxH + gapY);
        const shot = shots[i];
        const img = loadedImages[i];
        ctx.save();
        drawRoundedRect(ctx, padX, y, boxW, boxH, 10 * exportScale);
        ctx.clip();
        if (img) {
          drawCoverImage(ctx, img, padX, y, boxW, boxH);
        } else {
          ctx.fillStyle = frame === "film" ? "#21232e" : "rgba(40, 30, 36, 0.08)";
          ctx.fillRect(padX, y, boxW, boxH);
          ctx.fillStyle = palette.sub;
          ctx.font = `600 ${20 * exportScale}px ${family}`;
          ctx.textAlign = "center";
          ctx.fillText(`CUT 0${i + 1} · 장면을 찍어 주세요`, W / 2, y + boxH / 2 + 6 * exportScale);
          ctx.textAlign = "left";
        }
        ctx.restore();

        if (shot && showTime) {
          const label = formatDuration(shot.timeSec);
          ctx.fillStyle = "rgba(12, 13, 18, 0.72)";
          ctx.fillRect(padX + boxW - 92 * exportScale, y + boxH - 36 * exportScale, 80 * exportScale, 26 * exportScale);
          ctx.fillStyle = "#fde68a";
          ctx.font = `700 ${15 * exportScale}px ${mono}`;
          ctx.fillText(label, padX + boxW - 82 * exportScale, y + boxH - 18 * exportScale);
        }
      }
    }

    ctx.fillStyle = palette.ink;
    ctx.font = `700 ${24 * exportScale}px ${family}`;
    const line = caption.trim() || displayTitle(title);
    ctx.fillText(truncateCanvasText(ctx, line, W - padX * 2), padX, H - 68 * exportScale);

    ctx.fillStyle = palette.sub;
    ctx.font = `600 ${15 * exportScale}px ${family}`;
    ctx.fillText(branding.footer, padX, H - 34 * exportScale);

    if (stickersToDraw?.length) {
      const stickerRatio = W / 420;
      for (const s of stickersToDraw) {
        ctx.save();
        ctx.translate(s.nx * W, s.ny * H);
        ctx.rotate((s.rot * Math.PI) / 180);
        const scaledSize = s.size * stickerRatio;
        if (s.text.length > 2) {
          ctx.font = `800 ${Math.round(scaledSize * 0.44)}px ${mono}`;
          const pad = Math.round(scaledSize * 0.45);
          const tw = ctx.measureText(s.text).width + pad * 2;
          const th = Math.round(scaledSize * 0.92);
          ctx.fillStyle = "#ffffff";
          drawRoundedRect(ctx, -tw / 2, -th / 2, tw, th, th / 2);
          ctx.fill();
          ctx.strokeStyle = palette.accent;
          ctx.lineWidth = Math.max(2, 2 * exportScale);
          ctx.stroke();
          ctx.fillStyle = "#181a24";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(s.text, 0, 1 * exportScale);
        } else {
          ctx.font = `${scaledSize}px ${family}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = palette.accent;
          ctx.fillText(s.text, 0, 0);
        }
        ctx.restore();
      }
    }
  }, [caption, frame, shots, showTime, theme.accentHex, title]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    if (!dialog.open) dialog.show();
    // 전에 옮겨 둔 자리로 열고, 창 크기가 바뀌거나 접힘/펼침이 바뀌면 화면 안으로 다시 맞춘다
    const keepInView = () => placeWindow(windowOffsetRef.current.x, windowOffsetRef.current.y);
    const raf = window.requestAnimationFrame(keepInView);
    window.addEventListener("resize", keepInView);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", keepInView);
    };
  }, [open, captureOnly, placeWindow]);

  // 비모달 dialog.show() 사용 중 Esc 키로 창 닫기 지원 (입력창/한글 조합 중 제외)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      dialogRef.current?.close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // DOM 미리보기 스티커 크기를 저장 PNG 비율(W / 420)과 동일하게 맞추기 위해 무대 너비 추적
  useEffect(() => {
    if (!open || captureOnly) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const updateWidth = () => setStageWidth(stageEl.getBoundingClientRect().width);
    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [open, captureOnly, shots.length, frame]);

  useEffect(() => {
    if (!open || captureOnly || !previewCanvasRef.current) return;
    let cancelled = false;
    void renderPoster(previewCanvasRef.current, 0.5, null, () => cancelled).catch(() => {});
    return () => { cancelled = true; };
  }, [open, captureOnly, renderPoster]);

  const scrollToVideoTop = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const rect = video.getBoundingClientRect();
    const targetY = Math.max(0, rect.top + window.scrollY - 68);
    window.scrollTo({ top: targetY, behavior: "smooth" });
  }, [videoRef]);

  const openStudio = () => {
    const mobile = typeof window !== "undefined" && window.innerWidth <= 760;
    const compactMode = mobile && shots.length < 4;
    setCaptureOnly(compactMode);
    setOpen(true);
    if (mobile) scrollToVideoTop();
  };

  const renderShotList = () => shots.length > 0 && (
    <div className={styles.shotList}>
      {shots.map((shot, idx) => (
        <div key={shot.id} className={styles.shotThumb}>
          {/* eslint-disable-next-line @next/next/no-img-element -- 로컬 Canvas 캡처 dataURL 미리보기 */}
          <img src={shot.dataUrl} alt={`캡처 ${idx + 1}`} />
          <span>{formatDuration(shot.timeSec)}</span>
          <button
            type="button"
            aria-label={`${idx + 1}번 컷 지우기`} title={`${idx + 1}번 컷 지우기`}
            onClick={() => setShots(prev => prev.filter(item => item.id !== shot.id))}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
    </div>
  );

  const downloadPng = async () => {
    if (!shots.length || busy) return;
    playTactileSound("shutter");
    setBusy(true);
    try {
      const exportCanvas = document.createElement("canvas");
      await renderPoster(exportCanvas, 1.5, showStickers ? decoStickers : null);
      const blob = await new Promise<Blob>((resolve, reject) =>
        exportCanvas.toBlob(val => (val ? resolve(val) : reject(new Error("이미지 생성에 실패했어요."))), "image/png"),
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `media-archive-${singlePhotocard ? "photocard" : `${shots.length}cut`}-${frame}.png`;
      document.body.append(link);
      link.click();
      link.remove();
      if (revokeTimerRef.current !== null) window.clearTimeout(revokeTimerRef.current);
      revokeTimerRef.current = window.setTimeout(() => {
        URL.revokeObjectURL(url);
        revokeTimerRef.current = null;
      }, 10_000);
      toast("이미지를 저장했습니다.", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "이미지를 저장하지 못했어요.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={openStudio}
        title="영상 속 장면으로 즉석 네컷·포토카드 PNG 만들기"
      >
        <Icon name="camera" size={16} />
        4컷·포카{shots.length > 0 ? ` (${shots.length})` : ""}
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <dialog
          ref={dialogRef}
          className={styles.dialog}
          data-compact={captureOnly ? "true" : undefined}
          aria-label="즉석 4컷·포토카드 만들기"
          onClose={() => setOpen(false)}
        >
          <div className={styles.panel}>
            {/* 머리줄을 끌어 창을 옮긴다 (영상을 가리지 않게) */}
            <div
              className={styles.header}
              title="끌어서 창 옮기기"
              onPointerDown={startMoveWindow}
              onPointerMove={moveWindow}
              onPointerUp={endMoveWindow}
              onPointerCancel={endMoveWindow}
            >
              <div>
                <span className={styles.kicker}>INSTANT GOODS &amp; DECO STUDIO{draftSaved && shots.length > 0 ? " · 자동 임시저장됨" : ""}</span>
                <h2>{captureOnly ? `영상 보며 장면 찍기 (${shots.length}/4)` : "즉석 4컷 · 포카 자유 다꾸 메이커"}</h2>
              </div>
              <div className={styles.headerActions}>
                {captureOnly ? (
                  <button
                    type="button"
                    className={`btn ${shots.length >= 4 ? "btn-primary" : "btn-secondary"} btn-sm`}
                    onClick={() => setCaptureOnly(false)}
                  >
                    꾸미기·저장
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setCaptureOnly(true);
                      if (window.innerWidth <= 760) scrollToVideoTop();
                    }}
                  >
                    영상 보며 찍기
                  </button>
                )}
                <button type="button" className="icon-btn" onClick={() => dialogRef.current?.close()} aria-label="닫기" title="닫기">
                  <Icon name="x" size={18} />
                </button>
              </div>
            </div>

            {captureOnly ? (
              <div className={styles.compactBody}>
                <div className={styles.captureTop}>
                  <div className={styles.transport}>
                    <span className={styles.timeReadout}>{formatDuration(videoTime)}</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => seekBy(-5)}>-5초</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={toggleVideoPlay}>
                      <Icon name={videoPlaying ? "pause" : "play"} size={14} />
                      {videoPlaying ? "일시정지" : "재생"}
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => seekBy(5)}>+5초</button>
                  </div>
                  <div className={styles.captureActions}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={captureCurrentFrame}>
                      <Icon name="camera" size={15} />
                      지금 화면 찍기
                    </button>
                    {shots.length > 0 && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShots([])}>
                        비우기
                      </button>
                    )}
                  </div>
                </div>
                {renderShotList()}
              </div>
            ) : (
            <div className={styles.body}>
              <div className={styles.controls}>
                <div className={styles.captureBox}>
                  <div className={styles.captureTop}>
                    <strong>1. 장면 찍기 ({shots.length}/4)</strong>
                    <div className={styles.captureActions}>
                      <button type="button" className="btn btn-primary btn-sm" onClick={captureCurrentFrame}>
                        <Icon name="camera" size={15} />
                        지금 화면 찍기
                      </button>
                      {shots.length > 0 && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShots([])}>
                          비우기
                        </button>
                      )}
                    </div>
                  </div>
                  <div className={styles.transport}>
                    <span className={styles.timeReadout}>{formatDuration(videoTime)}</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => seekBy(-5)}>-5초</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={toggleVideoPlay}>
                      <Icon name={videoPlaying ? "pause" : "play"} size={14} />
                      {videoPlaying ? "일시정지" : "재생"}
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => seekBy(5)}>+5초</button>
                  </div>
                  {renderShotList()}
                </div>

                <div className={styles.section}>
                  <strong>2. 프레임 선택</strong>
                  <div className={styles.frameGrid}>
                    {FRAMES.map(option => (
                      <button
                        key={option.id}
                        type="button"
                        className={styles.frameBtn}
                        aria-pressed={frame === option.id}
                        onClick={() => {
                          playTactileSound("pop");
                          setFrame(option.id);
                        }}
                      >
                        <strong>{option.label}</strong>
                        <span>{option.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.section}>
                  <strong>3. 스티커 다꾸 (미리보기에서 드래그로 이동)</strong>
                  <div className={styles.palette}>
                    {STICKER_PALETTE.map(text => (
                      <button key={text} type="button" className={styles.paletteChip} onClick={() => addSticker(text)}>
                        {text}
                      </button>
                    ))}
                  </div>
                  {selectedSticker && showStickers && (
                    <div className={styles.inspector}>
                      <label>
                        <span>크기</span>
                        <input
                          type="range"
                          min={18}
                          max={56}
                          value={selectedSticker.size}
                          onChange={e => {
                            const size = Number(e.target.value);
                            setDecoStickers(prev => prev.map(s => (s.id === selectedSticker.id ? { ...s, size } : s)));
                          }}
                        />
                      </label>
                      <label>
                        <span>각도</span>
                        <input
                          type="range"
                          min={-45}
                          max={45}
                          value={selectedSticker.rot}
                          onChange={e => {
                            const rot = Number(e.target.value);
                            setDecoStickers(prev => prev.map(s => (s.id === selectedSticker.id ? { ...s, rot } : s)));
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setDecoStickers(prev => prev.filter(s => s.id !== selectedSticker.id));
                          setSelectedStickerId(null);
                        }}
                      >
                        삭제
                      </button>
                    </div>
                  )}
                </div>

                <div className={styles.section}>
                  <label className={styles.field}>
                    <strong>4. 한 줄 코멘트</strong>
                    <input
                      type="text"
                      className="input-field"
                      maxLength={32}
                      value={caption}
                      onChange={e => setCaption(e.target.value)}
                      placeholder="예: 260809 엔딩요정 미쳤다"
                    />
                  </label>
                  <div className={styles.toggles}>
                    <label>
                      <input type="checkbox" checked={showTime} onChange={e => setShowTime(e.target.checked)} />
                      <span>타임스탬프 스탬프</span>
                    </label>
                    <label>
                      <input type="checkbox" checked={showStickers} onChange={e => setShowStickers(e.target.checked)} />
                      <span>스티커 표시</span>
                    </label>
                  </div>
                </div>

                <div className={styles.footer}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!shots.length || busy}
                    onClick={() => void downloadPng()}
                  >
                    <Icon name="download" size={16} />
                    {busy ? "만드는 중…" : singlePhotocard ? "포토카드 PNG 저장" : `${shots.length || 4}컷 PNG 저장`}
                  </button>
                </div>
              </div>

              <div className={styles.previewWrap}>
                <span className={styles.previewLabel}>미리보기 (스티커 드래그 가능)</span>
                <div ref={stageRef} className={styles.previewStage} onPointerDown={() => setSelectedStickerId(null)}>
                  <canvas ref={previewCanvasRef} className={styles.canvas} />
                  {showStickers && (
                    <div className={styles.stickerLayer}>
                      {decoStickers.map(s => {
                        const isBadge = s.text.length > 2;
                        const ratio = stageWidth > 0 ? stageWidth / 420 : 0.78;
                        return (
                          <div
                            key={s.id}
                            className={`${styles.decoSticker}${isBadge ? ` ${styles.decoBadge}` : ""}${selectedStickerId === s.id ? ` ${styles.isSelected}` : ""}`}
                            style={{
                              left: `${s.nx * 100}%`,
                              top: `${s.ny * 100}%`,
                              fontSize: isBadge ? `${Math.round(s.size * 0.44 * ratio)}px` : `${Math.round(s.size * ratio)}px`,
                              transform: `translate(-50%, -50%) rotate(${s.rot}deg)`,
                            }}
                            onPointerDown={e => startDragSticker(s.id, e)}
                          >
                            {s.text}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
            )}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
