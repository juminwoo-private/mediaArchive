export const MAX_LYRICS_LENGTH = 100_000;
export const MAX_LYRICS_OFFSET_MS = 3_600_000;

export interface LyricCue {
  start: number;
  end?: number;
  text: string;
  estimated?: boolean;
}

export interface ParsedLyrics {
  format: "plain" | "lrc" | "vtt";
  text: string;
  cues: LyricCue[];
}

function captionText(text: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', apos: "'" };
  return text.replace(/<[^>]*>/g, "").replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|nbsp|quot|apos);/gi, (match, entity: string) => {
    if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? match;
    const code = entity.toLowerCase().startsWith("#x") ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
  }).trim();
}

function vttTime(value: string): number {
  if (!/^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}$/.test(value)) throw new Error("자막의 시간 형식을 확인해 주세요.");
  const parts = value.split(":").map(Number);
  return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
}

/** 일반 텍스트, 줄별 시간표시 LRC, WebVTT를 공통 재생 시점으로 읽는다. */
export function parseLyrics(raw: string): ParsedLyrics {
  if (raw.length > MAX_LYRICS_LENGTH) throw new Error("가사는 100,000자 이하로 입력해 주세요.");
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  const cues: LyricCue[] = [];
  let format: ParsedLyrics["format"] = "plain";
  if (/^WEBVTT(?:\s|$)/.test(text)) {
    format = "vtt";
    for (const block of text.split(/\n\s*\n/).slice(1)) {
      const lines = block.split("\n");
      if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
      const timingIndex = lines.findIndex(line => line.includes("-->"));
      if (timingIndex < 0) continue;
      const timing = lines[timingIndex].match(/^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/);
      if (!timing) throw new Error("자막의 시간 형식을 확인해 주세요.");
      const start = vttTime(timing[1]);
      const end = vttTime(timing[2]);
      if (end <= start) throw new Error("자막 종료 시간은 시작 시간보다 뒤여야 합니다.");
      const content = lines.slice(timingIndex + 1).join("\n");
      cues.push({ start, end, text: captionText(content), ...(/^<c\.estimated>/.test(content) ? { estimated: true } : {}) });
    }
  } else if (/\[\d{1,}:/.test(text)) {
    format = "lrc";
    const offsetTag = text.match(/^\[offset:([+-]?\d+)\]\s*$/im);
    const fileOffset = Number(offsetTag?.[1] ?? 0) / 1000;
    if (!Number.isFinite(fileOffset) || Math.abs(fileOffset * 1000) > MAX_LYRICS_OFFSET_MS) throw new Error("LRC 파일의 시간 보정 값을 확인해 주세요.");
    for (const line of text.split("\n")) {
      if (!line.trim() || /^\[(?:ar|al|ti|au|by|re|ve|length|offset):[^\]]*\]\s*$/i.test(line)) continue;
      const matches = [...line.matchAll(/\[(\d+):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
      const content = line.replace(/\[\d+:[^\]]*\]/g, "").trim();
      if (!matches.length || /\[\d+:/.test(line.replace(/\[(\d+):([0-5]\d)(?:[.:](\d{1,3}))?\]/g, ""))) {
        throw new Error("시간 가사는 각 줄에 [분:초.밀리초] 시간을 넣어 주세요.");
      }
      for (const match of matches) {
        const start = Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] ?? "0"}`) - fileOffset;
        if (!Number.isSafeInteger(Math.round(start * 1000))) throw new Error("가사 시간을 확인해 주세요.");
        cues.push({ start, text: content });
      }
    }
  }
  if (format !== "plain" && !cues.some(cue => cue.text)) throw new Error("파일에서 시간표시가 있는 가사를 찾지 못했습니다.");
  cues.sort((a, b) => a.start - b.start);
  // 번역 등 시작 시간이 같은 줄은 함께 표시한다.
  const merged: LyricCue[] = [];
  for (const cue of cues) {
    const previous = merged[merged.length - 1];
    if (previous && previous.start === cue.start && previous.end === cue.end) previous.text = [previous.text, cue.text].filter(Boolean).join("\n");
    else merged.push({ ...cue });
  }
  return { format, text, cues: merged };
}

export function validateLyricsInput(lyrics: unknown, offsetMs: unknown): string | null {
  if (lyrics !== undefined && lyrics !== null && typeof lyrics !== "string") return "가사는 텍스트로 입력해 주세요.";
  if (offsetMs !== undefined && (typeof offsetMs !== "number" || !Number.isInteger(offsetMs) || Math.abs(offsetMs) > MAX_LYRICS_OFFSET_MS)) {
    return "가사 시간 조절은 -3,600초부터 +3,600초까지 가능합니다.";
  }
  if (typeof lyrics === "string") {
    try { parseLyrics(lyrics); } catch (error) { return (error as Error).message; }
  }
  return null;
}

/** 양수 offset은 가사를 더 늦게 표시한다. VTT의 빈 구간에는 강조를 해제한다. */
export function activeLyricIndex(cues: LyricCue[], time: number, offsetMs: number): number {
  const target = time - offsetMs / 1000;
  let low = 0, high = cues.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (cues[mid].start <= target) { found = mid; low = mid + 1; }
    else high = mid - 1;
  }
  if (found >= 0 && cues[found].end !== undefined && target >= cues[found].end!) return -1;
  return found;
}

function timestamp(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  return `${String(Math.floor(ms / 3_600_000)).padStart(2, "0")}:${String(Math.floor(ms / 60_000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}

/** 브라우저 기본 자막 트랙으로 변환해 영상 자체의 전체화면에서도 가사를 표시한다. */
export function lyricsToVtt(cues: LyricCue[], offsetMs: number, duration?: number): string {
  const offset = offsetMs / 1000;
  const blocks = cues.flatMap((cue, i) => {
    const start = Math.max(0, cue.start + offset);
    const shiftedEnd = cue.end !== undefined ? cue.end + offset : cues[i + 1] ? cues[i + 1].start + offset : duration ?? start + 86400;
    // 다음 줄이 시작되면 이전 줄을 끝내 겹치는 VTT도 현재 가사만 표시한다.
    const end = Math.min(duration ?? Infinity, shiftedEnd, cues[i + 1] ? cues[i + 1].start + offset : Infinity);
    if (!cue.text || end <= start || (duration !== undefined && start >= duration)) return [];
    const escaped = cue.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return [`${timestamp(start)} --> ${timestamp(end)}\n${cue.estimated ? `<c.estimated>${escaped}</c>` : escaped}`];
  });
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}
