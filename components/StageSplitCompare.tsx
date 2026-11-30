"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { correspondingStageScene, prepareStageTiming } from "@/lib/stage-preview";
import type { LowQualityStatus } from "@/lib/media-transcode";
import styles from "./StageSplitCompare.module.css";

interface Stage {
  id: string;
  title: string;
  poster?: string;
  lowQualityReady: boolean;
  portrait: boolean;
  timing: { lyrics: string | null; lyricsOffsetMs: number; markers: { label: string; startSec: number; endSec: number }[] };
}
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const basisLabels = { lyrics: "가사 기준", marker: "구간 기준", anchors: "대응 지점 기준", relative: "영상 길이 기준 · 장면이 다를 수 있어요" };
const LOAD_TIMEOUT_MS = 12_000;
const BUFFER_TIMEOUT_MS = 15_000;
const QUALITY_POLL_MS = 5_000;

interface ComparisonProps {
  stages: [Stage, Stage];
  startAt: number;
}

export default function StageSplitCompare(props: ComparisonProps) {
  const [loadId, setLoadId] = useState(0);
  const [quality, setQuality] = useState<LowQualityStatus[]>(() =>
    props.stages.map(stage => stage.lowQualityReady ? "ready" : "pending"),
  );
  const [skipPreparation, setSkipPreparation] = useState(false);
  const { stages } = props;

  useEffect(() => {
    if (skipPreparation) return;
    const controller = new AbortController();
    const timers: ReturnType<typeof setTimeout>[] = [];
    stages.forEach((stage, index) => {
      if (stage.lowQualityReady) return;
      const check = async () => {
        const response = await fetch(`/api/media/${encodeURIComponent(stage.id)}/low-quality`, {
          method: "POST",
          signal: controller.signal,
        }).catch(() => null);
        const data = response?.ok ? await response.json().catch(() => null) : null;
        if (controller.signal.aborted) return;
        if (data?.status === "pending") {
          timers[index] = setTimeout(check, QUALITY_POLL_MS);
          return;
        }
        setQuality(current => current.map((status, at) =>
          at === index ? data?.status === "ready" ? "ready" : "unavailable" : status,
        ));
      };
      void check();
    });
    return () => {
      controller.abort();
      timers.forEach(timer => clearTimeout(timer));
    };
  }, [stages, skipPreparation]);

  function openAvailable() {
    setSkipPreparation(true);
    setQuality(current => current.map(status => status === "pending" ? "unavailable" : status));
  }

  return <ComparisonPlayer key={loadId} {...props} quality={quality} onOpenAvailable={openAvailable}
    onRetry={() => setLoadId(value => value + 1)} />;
}

function ComparisonPlayer({ stages, startAt, quality, onOpenAvailable, onRetry }: ComparisonProps & {
  quality: LowQualityStatus[];
  onOpenAvailable: () => void;
  onRetry: () => void;
}) {
  const videos = useRef<[HTMLVideoElement | null, HTMLVideoElement | null]>([null, null]);
  const wantsPlay = useRef(false);
  const attempt = useRef(0);
  const phase = useRef<"idle" | "starting" | "running">("idle");
  const initialized = useRef(false);
  const offsets = useRef<[number, number]>([0, 0]);
  const span = useRef(0);
  const [ready, setReady] = useState(false);
  const [playState, setPlayState] = useState<"paused" | "buffering" | "playing">("paused");
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audio, setAudio] = useState<0 | 1>(0);
  const [error, setError] = useState("");
  const [slowLoad, setSlowLoad] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [basis, setBasis] = useState<keyof typeof basisLabels>("relative");
  const [starts, setStarts] = useState<[number, number]>([0, 0]);
  const timing = useMemo(() => stages.map(stage => prepareStageTiming(stage.timing)), [stages]);
  const preparing = quality.includes("pending");

  const pause = useCallback(() => {
    attempt.current++;
    phase.current = "idle";
    videos.current.forEach(video => video?.pause());
    setPlayState(wantsPlay.current ? "buffering" : "paused");
  }, []);

  const failMedia = useCallback((index: number) => {
    wantsPlay.current = false;
    pause();
    setReady(false);
    setLoadFailed(true);
    setError(`${index === 0 ? "왼쪽" : "오른쪽"} 영상을 불러오지 못했어요. 다시 불러오거나 해당 영상을 개별로 열어 보세요.`);
  }, [pause]);

  async function resume(fromTap = false) {
    const pair = videos.current;
    if (!wantsPlay.current || !initialized.current || phase.current !== "idle") return;
    const [left, right] = pair;
    if (!left || !right || (!fromTap && pair.some(video => video && (video.readyState < 3 || video.seeking)))) return;
    const token = ++attempt.current;
    phase.current = "starting";
    try {
      await Promise.all([left.play(), right.play()]);
      if (token !== attempt.current || !wantsPlay.current) return;
      phase.current = "running";
      setPlayState("playing");
    } catch {
      if (token !== attempt.current) return;
      wantsPlay.current = false;
      pause();
      setError("두 영상을 함께 재생하지 못했어요. 재생 버튼을 다시 눌러 주세요.");
    }
  }

  const metadata = useCallback(() => {
    const [left, right] = videos.current;
    if (initialized.current || !left || !right || left.error || right.error) return;
    if (!Number.isFinite(left.duration) || !Number.isFinite(right.duration) || left.duration <= 0 || right.duration <= 0) return;
    const leftStart = Math.min(startAt, Math.max(0, left.duration - 5));
    const corresponding = correspondingStageScene(leftStart, left.duration, right.duration, timing[0], timing[1]);
    offsets.current = [leftStart, corresponding.start];
    setStarts([leftStart, corresponding.start]);
    span.current = Math.max(0, Math.min(left.duration - leftStart, right.duration - corresponding.start));
    initialized.current = true;
    left.currentTime = leftStart;
    right.currentTime = corresponding.start;
    setBasis(corresponding.basis);
    setDuration(span.current);
    setReady(span.current > 0);
  }, [startAt, timing]);

  useEffect(() => {
    // The media elements can finish loading before React attaches their event handlers.
    const frame = window.requestAnimationFrame(() => {
      const failedIndex = videos.current.findIndex(video => video?.error);
      if (failedIndex >= 0) failMedia(failedIndex);
      else metadata();
    });
    const timeout = preparing ? undefined : window.setTimeout(() => {
      if (!initialized.current) setSlowLoad(true);
    }, LOAD_TIMEOUT_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [metadata, failMedia, preparing]);

  const seek = useCallback((value: number) => {
    pause();
    const next = Math.max(0, Math.min(span.current, value));
    videos.current.forEach((video, index) => { if (video) video.currentTime = offsets.current[index] + next; });
    setElapsed(next);
  }, [pause]);

  useEffect(() => {
    if (playState !== "buffering") return;
    const timeout = window.setTimeout(() => {
      if (!wantsPlay.current || phase.current === "running") return;
      const [left, right] = videos.current;
      if (!left || !right) return;
      const retryAt = Math.min(left.currentTime - offsets.current[0], right.currentTime - offsets.current[1]);
      wantsPlay.current = false;
      seek(retryAt);
      setError("영상 로딩이 지연됐어요. 함께 재생을 누르면 이 위치에서 이어 볼 수 있어요.");
    }, BUFFER_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [playState, seek]);

  function toggle() {
    if (wantsPlay.current) { wantsPlay.current = false; pause(); return; }
    setError("");
    wantsPlay.current = true;
    setPlayState("buffering");
    videos.current.forEach(video => { if (video) video.preload = "auto"; });
    if (elapsed >= duration - .1) seek(0);
    void resume(true);
  }

  function switchAudio() {
    const selected = audio === 0 ? 1 : 0;
    // Mute both before changing the audible side; React also preserves these values.
    videos.current.forEach(video => { if (video) video.muted = true; });
    const video = videos.current[selected];
    if (video) video.muted = false;
    setAudio(selected);
  }

  useEffect(() => {
    const pair = videos.current;
    const timer = window.setInterval(() => {
      const [left, right] = pair;
      if (!left || !right || phase.current !== "running") return;
      const time = Math.max(0, left.currentTime - offsets.current[0]);
      setElapsed(Math.min(span.current, time));
      if (time >= span.current - .06) {
        wantsPlay.current = false;
        phase.current = "idle";
        attempt.current++;
        pair.forEach(video => video?.pause());
        setPlayState("paused");
        return;
      }
      const target = offsets.current[1] + time;
      if (!right.seeking && Math.abs(right.currentTime - target) > .18) right.currentTime = target;
    }, 100);
    const privacy = () => {
      wantsPlay.current = false;
      attempt.current++;
      phase.current = "idle";
      pair.forEach(video => { if (video) { video.pause(); video.removeAttribute("src"); video.load(); } });
      setReady(false);
      setPlayState("paused");
      setError("영상 공개 설정이 변경됐어요. 페이지를 새로고침해 주세요.");
    };
    window.addEventListener("media-privacy-change", privacy);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("media-privacy-change", privacy);
      wantsPlay.current = false;
      attempt.current = -1;
      pair.forEach(video => video?.pause());
    };
  }, []);

  return <section className={styles.compare} aria-labelledby="split-title">
    <header className={styles.header}><p>한 곡, 두 시선</p><h1 id="split-title">나란히 보는 무대</h1><p>대응 장면에서 함께 시작해요. 소리는 한쪽 무대에서만 들려요.</p></header>
    <div className={styles.pair} data-portrait={stages.some(stage => stage.portrait) || undefined}>
      {stages.map((stage, index) => <article key={stage.id} className={styles.stage}>
        <video ref={element => { videos.current[index] = element; }}
          src={quality[index] === "pending" ? undefined : `/api/stream?id=${encodeURIComponent(stage.id)}&type=video${quality[index] === "ready" ? "&q=720" : ""}`}
          poster={stage.poster} muted={audio !== index} playsInline preload="metadata" disablePictureInPicture disableRemotePlayback aria-label={`${index === 0 ? "왼쪽" : "오른쪽"} 무대: ${stage.title}`}
          onLoadedMetadata={metadata} onDurationChange={metadata} onCanPlay={() => void resume()} onSeeked={() => void resume()}
          onWaiting={() => { if (wantsPlay.current && phase.current === "running") pause(); }}
          onEnded={() => { wantsPlay.current = false; pause(); }}
          onError={() => failMedia(index)} />
        <div className={styles.caption}><span>{index === 0 ? "LEFT" : "RIGHT"} · {audio === index ? "소리 켜짐" : "음소거"}{quality[index] === "ready" && " · 720p"}</span><Link href={`/play/${stage.id}`}>{stage.title}</Link></div>
      </article>)}
    </div>
    <div className={styles.controls}>
      <div className={styles.buttons}><button type="button" onClick={toggle} disabled={!ready}>{playState === "buffering" ? "재생 대기 취소" : playState === "playing" ? "함께 일시정지" : "함께 재생"}</button><button type="button" onClick={switchAudio} disabled={!ready}>소리: {audio === 0 ? "왼쪽 무대" : "오른쪽 무대"} ⇄</button><span className={styles.time}>{clock(elapsed)} / {clock(duration)}</span></div>
      <label className={styles.seek}>함께 탐색<input type="range" min={0} max={duration || 1} step={.1} value={elapsed} disabled={!ready} onChange={event => seek(Number(event.target.value))} aria-valuetext={`${clock(elapsed)} / ${clock(duration)}`} /></label>
      <p className={styles.note} role="status">{ready
        ? playState === "buffering" ? "두 영상을 재생할 수 있게 준비하는 중이에요." : `${basisLabels[basis]} · 대응 시작 ${clock(starts[0])} / ${clock(starts[1])}`
        : !loadFailed && (preparing ? "720p 영상을 준비하고 있어요. 처음에는 시간이 걸릴 수 있어요."
          : slowLoad ? "영상 정보를 불러오는 데 시간이 걸리고 있어요." : "두 영상의 정보를 불러오는 중이에요.")}</p>
      {error && <p role="alert">{error}</p>}
      {preparing && <div className={styles.buttons}>
        <button type="button" onClick={onOpenAvailable}>원본으로 먼저 열기</button>
      </div>}
      {!ready && (loadFailed || slowLoad) && <div className={styles.buttons}>
        <button type="button" onClick={onRetry}>다시 불러오기</button>
      </div>}
    </div>
  </section>;
}
