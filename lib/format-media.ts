// 영상 길이·해상도 표시 형식 (카드·재생·재생목록 화면 공용)

/** 촬영일·추가일 표시. 잘못 입력된 연도나 날짜는 화면에 노출하지 않는다. */
export function formatMediaDate(value: string | Date | null | undefined): string {
  const date = validMediaDate(value);
  return date ? date.toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" }) : "";
}

/** 포토카드 날짜 도장. 작은 카드에는 "26.08.09", 대표 사진에는 "2026. 08. 09"를 쓴다. */
export function formatStampDate(value: string | Date | null | undefined, style: "short" | "full" = "short"): string {
  const date = validMediaDate(value);
  if (!date) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  const year = style === "full" ? date.getFullYear() : two(date.getFullYear() % 100);
  return [year, two(date.getMonth() + 1), two(date.getDate())].join(style === "full" ? ". " : ".");
}

/** "새로 추가한 영상" 줄의 추가 시각: 오늘·어제·N일 전·N주 전, 한 달이 넘으면 날짜. fresh는 일주일 안 */
export function formatAddedAgo(value: string | Date | null | undefined, now = new Date()): { text: string; fresh: boolean } | null {
  const date = validMediaDate(value);
  if (!date) return null;
  // 시각이 아니라 달력 날짜로 센다 (어젯밤 11시에 추가한 영상은 "어제")
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.max(0, Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000));
  const two = (n: number) => String(n).padStart(2, "0");
  const text = days === 0 ? "오늘"
    : days === 1 ? "어제"
    : days < 7 ? `${days}일 전`
    : days < 30 ? `${Math.floor(days / 7)}주 전`
    : date.getFullYear() === now.getFullYear() ? `${two(date.getMonth() + 1)}.${two(date.getDate())}`
    : formatStampDate(date);
  return { text: `${text} 추가`, fresh: days < 7 };
}

function validMediaDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  const year = date.getFullYear();
  if (!Number.isFinite(date.getTime()) || year < 1900 || year > new Date().getFullYear() + 1) return null;
  return date;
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

/** 태그 스티커 색 번호(1~6). 같은 태그는 어느 화면에서나 같은 색 */
export const STICKER_TONES = 6;
export function stickerTone(name: string): number {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return (hash % STICKER_TONES) + 1;
}

/** 세로 해상도 → "1080p", 2160 이상은 "4K" */
export function formatResolution(height: number | null | undefined): string {
  if (!height) return "";
  if (height >= 4320) return "8K";
  if (height >= 2160) return "4K";
  return `${height}p`;
}
