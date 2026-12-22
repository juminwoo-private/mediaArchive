"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { loadCanvasFonts } from "@/lib/canvas-fonts";
import { formatDuration, formatStampDate } from "@/lib/format-media";
import { HIGHLIGHT_SEC } from "@/lib/highlight";
import { getThumbnailSrc } from "@/lib/media-url";
import { stageCompareHref } from "@/lib/share-url";
import { useUiTheme } from "@/lib/use-ui-theme";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./StageVersusGame.module.css";

export interface VersusStage {
  id: string;
  title: string;
  song: string | null;
  stageLabel: string;
  artist: string | null;
  thumbnailPath: string | null;
  recordedAt: string | null;
  startSec: number;
  durationSec: number | null;
  lowQuality: boolean;
  sceneLabel: string;
}

export interface VersusDeck {
  id: string;
  label: string;
  size: 2 | 4 | 8;
  stages: VersusStage[];
}

function shuffleAndTake(list: VersusStage[], count: number): VersusStage[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

function roundTitle(length: number, matchIndex: number) {
  const total = length / 2;
  if (length === 2) return "결승전 · FINAL";
  return `${length}강 · ${matchIndex + 1} / ${total} 경기`;
}

export default function StageVersusGame({ decks }: { decks: VersusDeck[] }) {
  const toast = useToast();
  const { theme } = useUiTheme();
  const [deckId, setDeckId] = useState(decks[0]?.id ?? "");
  const activeDeck = useMemo(() => decks.find(d => d.id === deckId) ?? decks[0], [decks, deckId]);

  // 초기 서버/클라이언트 일치를 위해 첫 진입은 deck 순서대로 자르고, 다시 시작 시 셔플한다.
  const [bracket, setBracket] = useState<VersusStage[]>(() => (activeDeck ? activeDeck.stages.slice(0, activeDeck.size) : []));
  const [nextRound, setNextRound] = useState<VersusStage[]>([]);
  const [matchIdx, setMatchIdx] = useState(0);
  const [previewSide, setPreviewSide] = useState<0 | 1 | null>(null);
  const [fallbackOriginalIds, setFallbackOriginalIds] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);
  const revokeTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (revokeTimerRef.current !== null) window.clearTimeout(revokeTimerRef.current);
  }, []);

  const startDeck = useCallback((deck: VersusDeck, shuffle: boolean) => {
    setDeckId(deck.id);
    setBracket(shuffle ? shuffleAndTake(deck.stages, deck.size) : deck.stages.slice(0, deck.size));
    setNextRound([]);
    setMatchIdx(0);
    setPreviewSide(null);
  }, []);

  const choose = (side: 0 | 1) => {
    if (bracket.length < 2) return;
    const picked = bracket[matchIdx * 2 + side];
    if (!picked) return;
    const updatedNext = [...nextRound, picked];
    const nextMatch = matchIdx + 1;
    if (nextMatch * 2 >= bracket.length) {
      playTactileSound(updatedNext.length === 1 ? "chime" : "pop");
      setBracket(updatedNext);
      setNextRound([]);
      setMatchIdx(0);
    } else {
      playTactileSound("pop");
      setNextRound(updatedNext);
      setMatchIdx(nextMatch);
    }
    setPreviewSide(null);
  };

  const winner = bracket.length === 1 ? bracket[0] : null;
  const left = !winner ? bracket[matchIdx * 2] : undefined;
  const right = !winner ? bracket[matchIdx * 2 + 1] : undefined;

  const downloadWinnerCard = async () => {
    if (!winner || exporting) return;
    setExporting(true);
    try {
      await loadCanvasFonts();
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 1200;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("이미지를 만들 수 없는 브라우저입니다.");

      const family = getComputedStyle(document.body).fontFamily || '"Malgun Gothic", sans-serif';
      const mono = `ui-monospace, Consolas, ${family}`;
      ctx.fillStyle = "#14121d";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const glow = ctx.createRadialGradient(840, 140, 0, 840, 140, 860);
      glow.addColorStop(0, theme.accentHex);
      glow.addColorStop(1, "#14121d");
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, 760);
      ctx.globalAlpha = 1;

      const thumbSrc = getThumbnailSrc(winner.id, winner.thumbnailPath);
      if (thumbSrc && thumbSrc.startsWith("/")) {
        const img = await new Promise<HTMLImageElement | null>(resolve => {
          const el = new window.Image();
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = thumbSrc;
        });
        if (img) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(72, 190, 816, 510, 24);
          ctx.clip();
          const imgRatio = img.width / img.height;
          const boxRatio = 816 / 510;
          let sx = 0, sy = 0, sw = img.width, sh = img.height;
          if (imgRatio > boxRatio) { sw = img.height * boxRatio; sx = (img.width - sw) / 2; }
          else { sh = img.width / boxRatio; sy = (img.height - sh) / 2; }
          ctx.drawImage(img, sx, sy, sw, sh, 72, 190, 816, 510);
          ctx.restore();
        }
      } else {
        ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
        ctx.beginPath();
        ctx.roundRect(72, 190, 816, 510, 24);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = `700 32px ${family}`;
        ctx.textAlign = "center";
        ctx.fillText(winner.artist || "TODAY'S STAGE", 480, 452);
        ctx.textAlign = "left";
      }

      ctx.fillStyle = theme.accentHex;
      ctx.font = `700 24px ${mono}`;
      ctx.fillText("15s STAGE VERSUS // TODAY'S WINNER", 72, 118);

      ctx.fillStyle = "#cfc8da";
      ctx.font = `600 30px ${family}`;
      ctx.fillText(winner.artist || "MEDIA ARCHIVE", 72, 790);

      ctx.fillStyle = "#ffffff";
      ctx.font = `800 44px ${family}`;
      const line = winner.stageLabel.length > 24 ? `${winner.stageLabel.slice(0, 23)}…` : winner.stageLabel;
      ctx.fillText(line, 72, 858);

      ctx.fillStyle = "#b6afc4";
      ctx.font = `600 26px ${mono}`;
      ctx.fillText(`KILLING PART ${formatDuration(winner.startSec)} · ${winner.sceneLabel}`, 72, 932);
      ctx.fillText(`DECK: ${activeDeck.label}`, 72, 1090);

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(val => (val ? resolve(val) : reject(new Error("저장에 실패했어요."))), "image/png"),
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stage-versus-winner-${winner.id}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      if (revokeTimerRef.current !== null) window.clearTimeout(revokeTimerRef.current);
      revokeTimerRef.current = window.setTimeout(() => {
        URL.revokeObjectURL(url);
        revokeTimerRef.current = null;
      }, 10_000);
      toast("우승 결과 카드를 저장했어요.", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "결과 카드를 만들지 못했어요.", "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <label className={styles.deckPicker}>
          <span>대진 테마</span>
          <select
            className="input-field"
            value={activeDeck.id}
            onChange={e => {
              const found = decks.find(d => d.id === e.target.value);
              if (found) startDeck(found, true);
            }}
          >
            {decks.map(deck => (
              <option key={deck.id} value={deck.id}>{deck.label}</option>
            ))}
          </select>
        </label>

        <div className={styles.status}>
          <span className={styles.roundBadge}>
            {winner ? "최종 우승 선정" : roundTitle(bracket.length, matchIdx)}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => startDeck(activeDeck, true)}>
            <Icon name="refresh" size={15} />
            새 대진 섞기
          </button>
        </div>
      </div>

      {!winner && left && right ? (
        <div className={styles.arena}>
          {[left, right].map((stage, idx) => {
            const side = idx as 0 | 1;
            const isPlaying = previewSide === side;
            const thumb = getThumbnailSrc(stage.id, stage.thumbnailPath);
            const stamp = formatStampDate(stage.recordedAt);
            return (
              <article key={`${stage.id}-${matchIdx}-${side}`} className={styles.card}>
                <div className={styles.mediaBox}>
                  {isPlaying ? (
                    <video
                      src={`/api/stream?id=${encodeURIComponent(stage.id)}&type=video${stage.lowQuality && !fallbackOriginalIds[stage.id] ? "&q=720" : ""}#t=${stage.startSec}`}
                      poster={thumb ?? undefined}
                      autoPlay
                      playsInline
                      className={styles.video}
                      onError={() => {
                        if (stage.lowQuality && !fallbackOriginalIds[stage.id]) {
                          setFallbackOriginalIds(prev => ({ ...prev, [stage.id]: true }));
                        } else {
                          toast("미리보기 영상을 불러오지 못했어요.", "error");
                          setPreviewSide(null);
                        }
                      }}
                      onLoadedMetadata={event => {
                        const video = event.currentTarget;
                        const safeStart = Number.isFinite(video.duration) && video.duration > 0
                          ? Math.min(stage.startSec, Math.max(0, video.duration - 1))
                          : stage.startSec;
                        if (safeStart > 0 && Math.abs(video.currentTime - safeStart) > 1) {
                          video.currentTime = safeStart;
                        }
                      }}
                      onTimeUpdate={event => {
                        const video = event.currentTarget;
                        const safeStart = Number.isFinite(video.duration) && video.duration > 0
                          ? Math.min(stage.startSec, Math.max(0, video.duration - 1))
                          : stage.startSec;
                        const clipEnd = safeStart + HIGHLIGHT_SEC;
                        if (video.currentTime >= clipEnd || video.ended) {
                          video.currentTime = safeStart;
                          void video.play().catch(() => {});
                        }
                      }}
                    />
                  ) : (
                    thumb && <Image src={thumb} alt="" fill unoptimized sizes="(max-width: 760px) 100vw, 45vw" />
                  )}
                  <span className={styles.timePill}>{formatDuration(stage.startSec)} · {stage.sceneLabel}</span>
                  <button
                    type="button"
                    className={styles.previewBtn}
                    aria-pressed={isPlaying}
                    onClick={() => setPreviewSide(isPlaying ? null : side)}
                  >
                    <Icon name={isPlaying ? "pause" : "play"} size={14} />
                    {isPlaying ? "미리보기 끄기" : "15초 소리 미리보기"}
                  </button>
                </div>

                <div className={styles.cardBody}>
                  <div className={styles.meta}>
                    {stage.artist && <span>{stage.artist}</span>}
                    {stamp && <span className={styles.stamp}>{stamp}</span>}
                  </div>
                  <h2 className={styles.stageTitle}>{stage.stageLabel}</h2>
                  <button type="button" className="btn btn-primary" onClick={() => choose(side)}>
                    <Icon name="heart" size={16} />
                    이 무대 선택하기
                  </button>
                </div>
              </article>
            );
          })}

          <div className={styles.vsDivider}>
            <span className={styles.vsBadge}>VS</span>
            <Link
              href={stageCompareHref(left.id, right.id, left.startSec)}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.compareLink}
              title="두 무대를 나란히 놓고 동시에 비교하기"
            >
              나란히 비교 →
            </Link>
          </div>
        </div>
      ) : winner ? (
        <section className={styles.winnerCard} aria-label="최종 우승 무대">
          <div className={styles.winnerMedia}>
            {getThumbnailSrc(winner.id, winner.thumbnailPath) && (
              <Image src={getThumbnailSrc(winner.id, winner.thumbnailPath)!} alt="" fill unoptimized sizes="320px" />
            )}
            <span className={styles.crown}>
              <Icon name="trophy" size={16} />
              TODAY&apos;S PICK
            </span>
          </div>

          <div className={styles.winnerBody}>
            <span className={styles.kicker}>FINAL WINNER</span>
            <h2>{winner.stageLabel}</h2>
            <p className={styles.winnerSub}>
              {[winner.artist, `${formatDuration(winner.startSec)} ${winner.sceneLabel}`].filter(Boolean).join(" · ")}
            </p>
            <div className={styles.winnerActions}>
              <Link href={`/play/${winner.id}?t=${winner.startSec}`} className="btn btn-primary">
                <Icon name="play" size={16} />
                우승 무대 보러 가기
              </Link>
              <button type="button" className="btn btn-secondary" disabled={exporting} onClick={() => void downloadWinnerCard()}>
                <Icon name="download" size={16} />
                {exporting ? "만드는 중…" : "결과 카드 PNG 저장"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => startDeck(activeDeck, true)}>
                <Icon name="refresh" size={16} />
                다시 하기
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
