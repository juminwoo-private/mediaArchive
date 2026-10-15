// 영상 길이·해상도 표시 형식 (카드·재생·재생목록 화면 공용)

/** 촬영일·추가일 표시. 잘못 입력된 연도나 날짜는 화면에 노출하지 않는다. */
export function formatMediaDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  const year = date.getFullYear();
  if (!Number.isFinite(date.getTime()) || year < 1900 || year > new Date().getFullYear() + 1) return "";
  return date.toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" });
}

/** 초 → "3:05" / "1:02:03" */
export function formatDuration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds < 0) return "";
  const sec = Math.floor(totalSeconds);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** 카드용 짧은 제목: 앞에 붙은 [4K]·【MV】 같은 괄호 표기를 뗀다. 원래 제목은 툴팁·재생 화면에 그대로 보인다 */
export function displayTitle(title: string): string {
  return title
    .replace(/^\s*(?:[[【][^\]】]*[\]】]\s*)+/, "")
    .replace(/(?:\s+#[^\s]+)+\s*$/, "")
    .trim() || title;
}

/** 세로 해상도 → "1080p", 2160 이상은 "4K" */
export function formatResolution(height: number | null | undefined): string {
  if (!height) return "";
  if (height >= 4320) return "8K";
  if (height >= 2160) return "4K";
  return `${height}p`;
}
