// 다른 앱(네비 안내 등)이 잠깐 소리를 가져가 재생이 멈추면 안드로이드 크롬은 "정지"로 보고 화면 뒤에서 소리 낼 권한을 놓는다.
// 권한은 화면 뒤에서 되찾을 수 없어, 다시 재생돼도 소리가 막히고 다음 곡에서 멈춘다. 그래서 잠깐은 "재생 중"이라고 알려 권한을 지킨다.

// 밖에서 멈춘 채 이만큼 지나면 놓는다 (이어폰을 뺀 경우처럼 다시 틀리지 않을 때 "재생 중"으로 남지 않게)
export const SESSION_HOLD_MS = 60_000;

let holdTimer: ReturnType<typeof setTimeout> | undefined;
/** 이 앱에서 멈췄는지 (단추·잠금 화면·취침 타이머 등). 다시 틀 때까지 유지한다 */
let stoppedHere = false;

function setPlaybackState(state: MediaSessionPlaybackState) {
  clearTimeout(holdTimer);
  if (navigator.mediaSession) navigator.mediaSession.playbackState = state;
}

export function sessionPlaying() {
  stoppedHere = false;
  setPlaybackState("playing");
}

/** 이 앱에서 멈출 때: <video>를 멈추기 전에 부른다. "none"은 브라우저가 실제 재생 상태대로 표시한다 */
export function sessionStopped() {
  stoppedHere = true;
  setPlaybackState("none");
}

/** <video>의 pause 이벤트: 화면 뒤에서 이 앱이 멈춘 것이 아니면 잠깐 "재생 중"을 유지한다 */
export function sessionPaused() {
  if (stoppedHere || !document.hidden) return setPlaybackState("none");
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => setPlaybackState("none"), SESSION_HOLD_MS);
}
