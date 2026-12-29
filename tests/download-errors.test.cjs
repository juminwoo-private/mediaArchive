const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { getFriendlyErrorMessage } = modules()("lib/download-errors.ts");

test("getFriendlyErrorMessage는 구체적인 yt-dlp 오류 원인을 우선 분류한다", () => {
  assert.equal(
    getFriendlyErrorMessage("yt-dlp failed (exit 1): ERROR: unable to download video data: HTTP Error 403: Forbidden"),
    "영상 서버에서 다운로드를 거부했습니다(HTTP 403). yt-dlp를 최신 버전으로 업데이트한 뒤 다시 시도해 주세요.",
  );
  assert.equal(
    getFriendlyErrorMessage("yt-dlp failed (exit 1): ERROR: HTTP Error 429: Too Many Requests"),
    "요청이 너무 많아 일시적으로 차단되었습니다(HTTP 429). 잠시 후 다시 시도해 주세요.",
  );
  assert.equal(
    getFriendlyErrorMessage("yt-dlp failed (exit 1): ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies"),
    "로그인·회원 전용 또는 연령·봇 확인이 필요한 영상이라 자동으로 다운로드할 수 없습니다.",
  );
  assert.equal(
    getFriendlyErrorMessage("yt-dlp failed (exit 1): ERROR: [youtube] abc: Private video. Sign in if you've been granted access"),
    "비공개·삭제되었거나 멤버십 전용 영상이라 다운로드할 수 없습니다.",
  );
  assert.equal(
    getFriendlyErrorMessage("yt-dlp failed (exit 1): ERROR: [youtube] abc: The uploader has not made this video available in your country"),
    "지역 제한이 걸려 있어 다운로드할 수 없는 영상입니다.",
  );
});

test("getFriendlyErrorMessage는 일반 yt-dlp 및 ffmpeg 기본 안내를 유지한다", () => {
  assert.equal(
    getFriendlyErrorMessage("yt-dlp failed (exit 1) and produced no output files"),
    "다운로드 엔진 처리 중 오류가 발생했습니다. 지원되는 영상 링크인지 확인해 주세요.",
  );
  assert.equal(
    getFriendlyErrorMessage("ffmpeg exit 1: Invalid data found"),
    "영상 변환 및 저장(ffmpeg) 과정에서 오류가 발생했습니다.",
  );
});
