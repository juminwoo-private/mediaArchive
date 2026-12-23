"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { SubtitleSourceLanguage } from "@/lib/subtitle-languages";

export type AutoSubtitleStatus = "none" | "queued" | "running" | "paused" | "done" | "failed";
/** 자동 번역 자막 트랙의 언어 표시 (자막 선택 값) */
export const AUTO_TRACK_LANG = "ko-auto";
export const AUTO_TRACK_LABEL = "한국어 (자동 번역)";
const POLL_MS = 4_000;

interface AutoSubtitleInfo {
  status: AutoSubtitleStatus;
  cancelling?: boolean;
  progress: number;
  stage?: string;
  transcribedSeconds?: number;
  translatedCues?: number;
  totalCues?: number;
  completedWindows?: number[];
  durationSec?: number | null;
  notice: string;
  lang?: string | null;
  lastSeq: number;
  /** 번역이 안 된(원문 그대로인) 줄 수. 다시 시작하면 이 줄만 다시 번역한다 */
  untranslated: number;
  cues: { id: number; start: number; end: number; text: string }[];
}

/**
 * 자동 번역 자막 (lib/auto-subtitles.ts). 만드는 중이면 몇 초마다 새로 번역된 줄만 받아
 * 스크립트로 만든 자막 트랙에 바로 넣는다 (트랙 파일을 다시 불러오면 깜빡이고 선택이 풀리므로)
 */
export function useAutoSubtitles(videoRef: RefObject<HTMLVideoElement | null>, mediaId: string, initialStatus: AutoSubtitleStatus) {
  const [status, setStatus] = useState(initialStatus);
  const [language, setLanguage] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState("");
  const [cueCount, setCueCount] = useState(0);
  const [untranslated, setUntranslated] = useState(0);
  const [stage, setStage] = useState("");
  const [summary, setSummary] = useState("");
  const [ranges, setRanges] = useState("");
  const trackRef = useRef<TextTrack | null>(null);
  const cuesRef = useRef(new Map<number, VTTCue>());
  const seqRef = useRef(0);
  // 같은 플레이어가 다른 영상을 이어받으면(VideoPlayer onHandoff) 이전 영상의 자막을 비우고 새로 받는다
  const loadedIdRef = useRef(mediaId);
  const [syncedId, setSyncedId] = useState(mediaId);
  if (mediaId !== syncedId) {
    setSyncedId(mediaId);
    setStatus(initialStatus);
    setLanguage(null);
    setCancelling(false);
    setProgress(0);
    setNotice("");
    setCueCount(0);
    setUntranslated(0);
    setStage("");
    setSummary("");
    setRanges("");
  }
  useEffect(() => {
    if (loadedIdRef.current === mediaId) return;
    loadedIdRef.current = mediaId;
    for (const cue of cuesRef.current.values()) trackRef.current?.removeCue(cue);
    cuesRef.current.clear();
    seqRef.current = 0;
  }, [mediaId]);

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/media/${mediaId}/auto-subtitles?after=${seqRef.current}`, { cache: "no-store" }).catch(() => null);
    if (!response?.ok) return;
    const info: AutoSubtitleInfo = await response.json();
    if (loadedIdRef.current !== mediaId) return;
    setStatus(info.status);
    setLanguage(info.lang ?? null);
    setCancelling(Boolean(info.cancelling));
    setProgress(info.progress);
    setNotice(info.notice);
    setUntranslated(info.untranslated);
    setStage(info.stage || info.status);
    setSummary(`받아쓰기 ${Math.floor((info.transcribedSeconds || 0) / 60)}분 · 번역 ${info.translatedCues || 0}/${info.totalCues || 0}줄`);
    const windows = [...(info.completedWindows || [])].sort((a, b) => a - b);
    const groups: { start: number; end: number }[] = [];
    for (const window of windows) {
      const last = groups[groups.length - 1];
      if (last && last.end === window) last.end = window + 1;
      else groups.push({ start: window, end: window + 1 });
    }
    const time = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
    setRanges(groups.slice(0, 20).map(group => `${time(group.start * 120)}–${time(Math.min(group.end * 120, info.durationSec ?? Infinity))}`).join(", ") + (groups.length > 20 ? ` 외 ${groups.length - 20}구간` : ""));
    const video = videoRef.current;
    if (!video || !info.cues.length) return;
    if (!trackRef.current) {
      trackRef.current = video.addTextTrack("subtitles", AUTO_TRACK_LABEL, AUTO_TRACK_LANG);
      trackRef.current.mode = "hidden";
    }
    const track = trackRef.current;
    for (const cue of info.cues) {
      const previous = cuesRef.current.get(cue.id);
      if (previous) track.removeCue(previous);
      cuesRef.current.delete(cue.id);
      if (!cue.text) continue; // 번역이 빈 줄 = 받아쓰기 오류로 본 줄
      const added = new VTTCue(cue.start, cue.end, cue.text);
      track.addCue(added);
      cuesRef.current.set(cue.id, added);
    }
    seqRef.current = Math.max(seqRef.current, info.lastSeq);
    setCueCount(cuesRef.current.size);
  }, [mediaId, videoRef]);

  // 이미 만든(또는 만들다 멈춘) 자막은 처음에 한 번 받아 온다
  useEffect(() => {
    if (initialStatus !== "none") void refresh();
  }, [initialStatus, refresh]);

  const active = status === "queued" || status === "running";
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const start = useCallback(async (startSec: number, sourceLanguage: SubtitleSourceLanguage = "auto") => {
    setNotice("");
    const response = await fetch(`/api/media/${mediaId}/auto-subtitles`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSec, sourceLanguage }) }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok) {
      setNotice(data?.error ?? `번역 자막을 시작하지 못했습니다 (${response?.status ?? "연결 실패"})`);
      return false;
    }
    setStatus(data.status);
    if (data.status === "done") void refresh();
    return true;
  }, [mediaId, refresh]);

  const stop = useCallback(async () => {
    await fetch(`/api/media/${mediaId}/auto-subtitles`, { method: "DELETE" }).catch(() => null);
    await refresh();
  }, [mediaId, refresh]);

  return { status, language, cancelling, progress, notice, cueCount, untranslated, active, start, stop, stage, summary, ranges, refresh, track: trackRef };
}
