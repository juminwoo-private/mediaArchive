/**
 * 로컬 시간 기준 YYYY-MM-DD 문자열.
 * toISOString()은 UTC 기준이라 한국 시간 00:00~08:59에는 전날 날짜가 나오므로 대신 사용한다.
 */
export function toLocalDateString(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
