// 다른 앱(네비 안내 등)이 잠깐 소리를 가져가 재생이 멈추면 안드로이드 크롬은 "정지"로 보고 화면 뒤에서 소리 낼 권한을 놓는다.
// 권한은 화면 뒤에서 되찾을 수 없어, 다시 재생돼도 소리가 막히고 다음 곡에서 멈춘다. 그래서 잠깐은 "재생 중"이라고 알려 권한을 지킨다.

// 밖에서 멈춘 채 이만큼 지나면 놓는다 (이어폰을 뺀 경우처럼 다시 틀리지 않을 때 "재생 중"으로 남지 않게)
export const SESSION_HOLD_MS = 60_000;

let holdTimer: ReturnType<typeof setTimeout> | undefined;
// 곡 사이에 소리가 비면(다음 곡을 못 받음 등) 안드로이드가 곧바로 크롬의 통신을 막고 약 30초 뒤 얼려, 다시 열 때까지 이어지지 않는다.
// 그동안 무음을 틀어 깨어 있게 한다. 통신이 오래 돌아오지 않으면 배터리를 위해 그만둔다
export const SILENCE_MAX_MS = 10 * 60_000;
// 5초 이하의 소리는 크롬이 알림음으로 보아 권한을 주지 않는다
const SILENCE_SEC = 10;
const SILENCE_RATE = 8_000;

let silence: HTMLAudioElement | undefined;
let silenceTimer: ReturnType<typeof setTimeout> | undefined;

/** 소리 없는 WAV (8비트 모노) */
function silentWav() {
  const size = SILENCE_RATE * SILENCE_SEC;
  const header = new DataView(new ArrayBuffer(44));
  const text = (offset: number, value: string) => [...value].forEach((char, i) => header.setUint8(offset + i, char.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + size, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, SILENCE_RATE, true);
  header.setUint32(28, SILENCE_RATE, true);
  header.setUint16(32, 1, true);
  header.setUint16(34, 8, true);
  text(36, "data");
  header.setUint32(40, size, true);
  return new Blob([header.buffer, new Uint8Array(size).fill(128)], { type: "audio/wav" });
}

/**
 * 화면 뒤에 있으면 다음 소리가 나올 때까지 무음을 튼다. 소리가 나오면(<video>의 playing) stopSilence로 끈다.
 * 소리가 끊기는 바로 그 순간에 불러야 한다 (1초만 늦어도 권한을 잃어 무음까지 막힌다).
 * 켰다 끄면 새 곡 첫머리가 1초쯤 버벅이므로 받아 둔 곡으로 바로 넘어갈 때는 부르지 않는다
 */
export function playSilence() {
  if (!document.hidden) return;
  if (!silence) {
    silence = new Audio(URL.createObjectURL(silentWav()));
    silence.loop = true;
  }
  if (!silence.paused) return;
  silence.play().catch(() => { /* 막히면 무음 없이 지금처럼 기다린다 */ });
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(stopSilence, SILENCE_MAX_MS);
}

export function stopSilence() {
  clearTimeout(silenceTimer);
  silence?.pause();
}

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
  stopSilence();
  setPlaybackState("none");
}

/** <video>의 pause 이벤트: 화면 뒤에서 이 앱이 멈춘 것이 아니면 잠깐 "재생 중"을 유지한다 */
export function sessionPaused() {
  if (stoppedHere || !document.hidden) return setPlaybackState("none");
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => setPlaybackState("none"), SESSION_HOLD_MS);
}
