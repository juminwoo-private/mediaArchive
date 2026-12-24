// 음성만 듣기 소리 파일을 서버에 물어본다 (재생 화면 전용).
// 휴대폰 통신이나 NAS가 잠깐 끊긴 것을 "소리 파일 없음"으로 보면 소리 파일보다 200배쯤 큰 원본 영상을 틀어 끊기므로 둘을 나눈다.

/** retry = 이번에는 확인하지 못함(통신 실패·서버 오류·NAS 응답 없음), unavailable = 만들 수 없는 영상, missing = 영상 파일 자체가 없음 */
export type AudioCopyAnswer = "ready" | "pending" | "unavailable" | "missing" | "retry";

const REQUEST_TIMEOUT_MS = 10_000;
// 다음 영상으로 넘어갈 때 그 소리 파일이 아직 없으면 이만큼 기다린다.
// 바로 영상으로 틀면 화면이 꺼진 휴대폰은 영상 재생을 멈추거나 큰 원본을 받다 끊기기 때문
const AUDIO_WAIT_MS = 30_000;
const AUDIO_WAIT_POLL_MS = 2_000;

/** 소리 파일이 없으면 만들게 하고 지금 상태를 받는다 */
export async function requestAudioCopy(id: string): Promise<AudioCopyAnswer> {
  const response = await fetch(`/api/media/${id}/low-quality?audio=1`, { method: "POST", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch(() => null);
  if (!response || response.status >= 500) return "retry";
  const data = await response.json().catch(() => null);
  if (data?.status === "ready" || data?.status === "pending") return data.status;
  if (data?.missing) return "missing";
  return data?.temporary ? "retry" : "unavailable";
}

/** 소리 파일로 틀 수 있을 때까지(최대 AUDIO_WAIT_MS) 기다린다. 소리 파일로 틀면 되는 상태면 true */
export async function waitForAudioCopy(id: string, stale: () => boolean, onWait: () => void): Promise<boolean> {
  const deadline = Date.now() + AUDIO_WAIT_MS;
  for (let first = true; ; first = false) {
    const answer = await requestAudioCopy(id);
    if (answer === "ready" || answer === "unavailable" || answer === "missing" || stale()) return answer === "ready";
    // 끝까지 확인하지 못했으면 영상보다 훨씬 가벼운 소리 파일부터 틀어 본다 (정말 없으면 재생 복구가 영상으로 바꾼다)
    if (Date.now() >= deadline) return answer === "retry";
    if (first) onWait();
    await new Promise(resolve => setTimeout(resolve, AUDIO_WAIT_POLL_MS));
    if (stale()) return false;
  }
}
