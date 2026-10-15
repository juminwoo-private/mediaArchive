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
  if (lower.includes("yt-dlp")) {
    return "다운로드 엔진 처리 중 오류가 발생했습니다. 지원되는 영상 링크인지 확인해 주세요.";
  }
  if (lower.includes("ffmpeg")) {
    return "영상 변환 및 저장(ffmpeg) 과정에서 오류가 발생했습니다.";
  }
  return err;
}
