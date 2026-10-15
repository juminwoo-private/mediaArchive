// 미리보기·쇼츠가 공유하는 "하이라이트 구간": 인트로를 건너뛰고 길이의 20% 지점부터 15초.
// 쇼츠는 저장된 구간 마커가 있으면 그 구간을 대신 튼다.

export const HIGHLIGHT_SEC = 15;

/** 하이라이트 시작 위치(초). 30초 이하로 짧은 영상은 처음부터 */
export const highlightStart = (durationSec?: number | null) =>
  durationSec && durationSec > 30 ? Math.floor(durationSec * 0.2) : 0;

/** 쇼츠에서 틀 구간: 첫 구간 마커가 있으면 그 구간, 없으면 기본 하이라이트 */
export function highlightRange(durationSec?: number | null, marker?: { startSec: number; endSec: number } | null) {
  return marker
    ? { start: marker.startSec, length: marker.endSec - marker.startSec }
    : { start: highlightStart(durationSec), length: HIGHLIGHT_SEC };
}
