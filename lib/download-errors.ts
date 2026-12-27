// 다운로드 오류 메시지를 사용자에게 보여줄 문장으로 바꾼다 (영상 추가·다운로드 목록 화면 공용)
export function getFriendlyErrorMessage(err: string): string {
  if (!err) return "알 수 없는 오류가 발생했습니다.";
  const lower = err.toLowerCase();
  if (lower.includes("econnreset") || lower.includes("fetch failed") || lower.includes("failed to fetch")) {
    return "영상 정보를 불러오는 중 연결이 지연되었거나 끊어졌습니다. URL을 확인하거나 잠시 후 다시 시도해 주세요.";
  }
  if (lower.includes("could not find m3u8") || lower.includes("cloudflare")) {
    return "영상 스트림을 찾을 수 없거나 보안 확인에 실패했습니다. 사이트 상태를 확인 후 다시 시도해 주세요.";
  }
  if (lower.includes("url is required")) {
    return "URL을 입력해 주세요.";
  }
  if (lower.includes("재생목록 주소")) {
    return "재생목록 주소는 저장할 수 없습니다. 영상 하나의 주소를 입력해 주세요.";
  }
  if (lower.includes("http error 403") || lower.includes("403: forbidden")) {
    return "영상 서버에서 다운로드를 거부했습니다(HTTP 403). yt-dlp를 최신 버전으로 업데이트한 뒤 다시 시도해 주세요.";
  }
  if (lower.includes("http error 412") || lower.includes("412: precondition failed")) {
    return "영상 서버(Bilibili 등)에서 일시적으로 요청을 차단했습니다(HTTP 412). 잠시 후 다시 시도해 주세요.";
  }
  if (lower.includes("http error 429") || lower.includes("too many requests")) {
    return "요청이 너무 많아 일시적으로 차단되었습니다(HTTP 429). 잠시 후 다시 시도해 주세요.";
  }
  if (
    lower.includes("sign in to confirm")
    || lower.includes("confirm your age")
    || lower.includes("age-restricted")
    || lower.includes("use --cookies")
    || err.includes("需要登录")
    || err.includes("大会员")
  ) {
    return "로그인·회원 전용 또는 연령·봇 확인이 필요한 영상이라 자동으로 다운로드할 수 없습니다.";
  }
  if (
    lower.includes("private video")
    || lower.includes("video unavailable")
    || lower.includes("members-only")
    || lower.includes("join this channel")
    || err.includes("视频不见了")
    || err.includes("稿件不可见")
  ) {
    return "비공개·삭제되었거나 멤버십 전용 영상이라 다운로드할 수 없습니다.";
  }
  if (
    lower.includes("not available in your country")
    || lower.includes("uploader has not made this video available")
    || err.includes("所在地区不可观看")
    || err.includes("地区限制")
  ) {
    return "지역 제한이 걸려 있어 다운로드할 수 없는 영상입니다.";
  }
  if (lower.includes("requested format is not available")) {
    return "선택한 화질 포맷을 이 영상에서 찾을 수 없습니다. 다른 화질(최고화질 등)로 다시 시도해 주세요.";
  }
  if (lower.includes("yt-dlp")) {
    return "다운로드 엔진 처리 중 오류가 발생했습니다. 지원되는 영상 링크인지 확인해 주세요.";
  }
  if (lower.includes("ffmpeg")) {
    return "영상 변환 및 저장(ffmpeg) 과정에서 오류가 발생했습니다.";
  }
  return err;
}
