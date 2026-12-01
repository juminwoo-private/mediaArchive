export const MAX_CHAPTERS_PER_MEDIA = 100;
export const CHAPTER_LABEL_MAX = 100;

export interface ParsedChapter {
  label: string;
  startSec: number;
  endSec: number;
}

const TIMESTAMP_RE = /^(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)$/;

/** "MM:SS" 또는 "H:MM:SS" 타임스탬프를 초 단위로 변환한다. */
export function parseTimestampToSec(token: string): number | null {
  const match = token.trim().match(TIMESTAMP_RE);
  if (!match) return null;
  const seconds = Number(match[3]);
  if (match[1] !== undefined) {
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (!Number.isFinite(hours) || minutes >= 60 || seconds >= 60) return null;
    return hours * 3600 + minutes * 60 + seconds;
  }
  const minutes = Number(match[2]);
  if (!Number.isFinite(minutes) || seconds >= 60) return null;
  return minutes * 60 + seconds;
}

function cleanChapterLabel(raw: string, fallbackIndex: number): string {
  const cleaned = raw
    .replace(/^[\s\-–—:|·•~]+/, "")
    .replace(/[\s\-–—:|·•~]+$/, "")
    .trim();
  return cleaned.slice(0, CHAPTER_LABEL_MAX) || `챕터 ${fallbackIndex}`;
}

/**
 * YouTube 설명란·댓글·직접 입력 텍스트에서 챕터 목록을 추출한다.
 * - "00:00 곡명", "[03:45] 곡명", "00:00 - 03:45 곡명", "1. 00:00 곡명", "곡명 03:45" 형식을 모두 지원한다.
 * - 타임스탬프가 없는 일반 설명 줄은 무시한다.
 */
export function parseChapterLines(text: string, durationSec?: number | null): ParsedChapter[] {
  const rawEntries: { startSec: number; explicitEnd?: number; label: string }[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. 앞쪽 범위/단일 타임스탬프: "[1.] 00:00 [- 03:45] 곡명" 또는 "[00:00] 곡명"
    const leading = line.match(
      /^(?:\d{1,2}\s*[.)]\s*)?[[(]?\s*((?:\d{1,3}:)?\d{1,2}:[0-5]\d)\s*[\])]?(?:\s*[-–—~]\s*[[(]?\s*((?:\d{1,3}:)?\d{1,2}:[0-5]\d)\s*[\])]?)?(?:\s+|$)(.*)$/,
    );
    if (leading) {
      const startSec = parseTimestampToSec(leading[1]);
      if (startSec !== null) {
        const endToken = leading[2] ? parseTimestampToSec(leading[2]) : null;
        const explicitEnd = endToken !== null && endToken > startSec ? endToken : undefined;
        rawEntries.push({
          startSec,
          explicitEnd,
          label: cleanChapterLabel(leading[3] ?? "", rawEntries.length + 1),
        });
        continue;
      }
    }

    // 2. 뒤쪽 타임스탬프: "곡명 03:45" 또는 "곡명 (03:45)"
    const trailing = line.match(/^(.*?)\s*[[(]?\s*((?:\d{1,3}:)?\d{1,2}:[0-5]\d)\s*[\])]?$/);
    if (trailing && trailing[1]?.trim()) {
      const startSec = parseTimestampToSec(trailing[2]);
      if (startSec !== null) {
        rawEntries.push({
          startSec,
          label: cleanChapterLabel(trailing[1], rawEntries.length + 1),
        });
      }
    }
  }

  if (rawEntries.length === 0) return [];

  // 시작 시각 오름차순 정렬 및 동일 시각 중복 제거
  const sorted = rawEntries.sort((a, b) => a.startSec - b.startSec);
  const deduped: typeof rawEntries = [];
  for (const entry of sorted) {
    if (deduped.length > 0 && Math.abs(deduped[deduped.length - 1].startSec - entry.startSec) < 0.5) {
      continue;
    }
    deduped.push(entry);
    if (deduped.length >= MAX_CHAPTERS_PER_MEDIA) break;
  }

  return deduped.map((entry, idx) => {
    const nextStart = deduped[idx + 1]?.startSec;
    let endSec: number;
    if (entry.explicitEnd && (!nextStart || entry.explicitEnd <= nextStart)) {
      endSec = entry.explicitEnd;
    } else if (nextStart !== undefined && nextStart > entry.startSec) {
      endSec = nextStart;
    } else if (durationSec && Number.isFinite(durationSec) && durationSec > entry.startSec) {
      endSec = durationSec;
    } else {
      endSec = entry.startSec + 180;
    }
    return {
      label: entry.label,
      startSec: entry.startSec,
      endSec,
    };
  });
}

function formatChapterTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** 챕터 목록을 편집기 textarea용 "MM:SS 곡명" 줄 형식으로 바꾼다. */
export function formatChaptersText(chapters: { label: string; startSec: number }[]): string {
  return [...chapters]
    .sort((a, b) => a.startSec - b.startSec)
    .map(c => `${formatChapterTimestamp(c.startSec)} ${c.label}`)
    .join("\n");
}
