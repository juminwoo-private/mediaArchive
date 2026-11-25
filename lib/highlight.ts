// 미리보기·쇼츠가 공유하는 "하이라이트 구간": 인트로를 건너뛰고 길이의 20% 지점부터 15초.
// 쇼츠는 저장된 구간 마커가 있으면 그 구간을 대신 튼다.

export const HIGHLIGHT_SEC = 15;
export const SCENE_PREVIEW_SEC = 5;

const HANGUL_INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

export function parseSceneTime(query: string): number | null {
  const time = query.trim().normalize("NFKC");
  if (!/^\d{1,6}(?::[0-5]?\d){1,2}$/.test(time)) return null;
  return time.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

export function matchesSceneLabel(label: string, query: string) {
  const name = label.normalize("NFC").toLowerCase();
  const term = query.trim().normalize("NFC").toLowerCase();
  if (name.includes(term)) return true;

  // 호환 자모(ㄹ)와 한글 자모(ᄅ)를 같은 초성으로 비교한다.
  const initials = term.replace(/\s/g, "").normalize("NFKD");
  if (!/^[\u1100-\u1112]+$/u.test(initials) || !/^[ㄱ-ㅎ\u1100-\u1112\s]+$/u.test(term)) return false;
  const pattern = Array.from(initials, ch => HANGUL_INITIALS[ch.charCodeAt(0) - 0x1100]).join("");
  const nameInitials = name.replace(/\s/g, "").replace(/[가-힣]/g, ch =>
    HANGUL_INITIALS[Math.floor((ch.charCodeAt(0) - 0xac00) / 588)]);
  return nameInitials.includes(pattern);
}

/** Three useful positions, rounded to a readable ten-second timestamp. */
export function scenePreviewPoints(durationSec?: number | null, markers: readonly { label: string; startSec: number }[] = [], markerLimit = 3) {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) return [];
  const wholeDuration = Math.floor(durationSec);
  const lastStart = Math.max(0, wholeDuration - SCENE_PREVIEW_SEC);
  const nearestTen = (fraction: number) => Math.min(lastStart, Math.round((wholeDuration * fraction) / 10) * 10);
  const candidates = [
    { label: "초반", start: nearestTen(0.1) },
    { label: "중반", start: nearestTen(0.43) },
    { label: "후반", start: nearestTen(0.81) },
  ];
  const points = new Map<number, string>();
  for (const point of candidates) {
    if (!points.has(point.start)) points.set(point.start, point.label);
  }
  const namedStarts = new Set<number>();
  for (const marker of [...markers].sort((a, b) => a.startSec - b.startSec)) {
    const label = marker.label.trim();
    if (!label || !Number.isFinite(marker.startSec) || marker.startSec < 0 || marker.startSec >= durationSec || namedStarts.has(marker.startSec)) continue;
    namedStarts.add(marker.startSec);
    const existing = points.get(marker.startSec);
    points.set(marker.startSec, existing ? `${existing} · ${label}` : label);
    if (namedStarts.size >= markerLimit) break;
  }
  return [...points].sort(([a], [b]) => a - b).map(([start, label]) => ({ start, label, saved: namedStarts.has(start) }));
}

/** 하이라이트 시작 위치(초). 30초 이하로 짧은 영상은 처음부터 */
export const highlightStart = (durationSec?: number | null) =>
  durationSec && durationSec > 30 ? Math.floor(durationSec * 0.2) : 0;

/** 쇼츠에서 틀 구간: 첫 구간 마커가 있으면 그 구간, 없으면 기본 하이라이트 */
export function highlightRange(durationSec?: number | null, marker?: { startSec: number; endSec: number } | null) {
  return marker
    ? { start: marker.startSec, length: marker.endSec - marker.startSec }
    : { start: highlightStart(durationSec), length: HIGHLIGHT_SEC };
}
