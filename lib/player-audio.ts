/** 자동 재생이 거절되어도 사용자가 고른 음소거 상태를 바꾸지 않는다. */
export async function playVideo(video: { play: () => Promise<void> }, onAutoplayBlocked?: () => void): Promise<boolean> {
  try { await video.play(); return true; }
  catch (error) {
    if (error instanceof Error && error.name === "NotAllowedError") onAutoplayBlocked?.();
    return false;
  }
}
