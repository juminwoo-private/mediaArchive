/**
 * 로컬 시간 기준 YYYY-MM-DD 문자열.
 * toISOString()은 UTC 기준이라 한국 시간 00:00~08:59에는 전날 날짜가 나오므로 대신 사용한다.
 */
export function toLocalDateString(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export const MIN_RECORDED_DATE = "1900-01-01";

/**
 * 촬영/공개 날짜가 1900년부터 오늘까지인지 본다. 연도를 잘못 넣은 값(1111년)이 연대기를 망가뜨리지 않게 한다.
 * 서버와 브라우저의 시간대가 달라도 오늘 날짜가 막히지 않게 하루 여유를 둔다.
 */
export function recordedDateError(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "올바르지 않은 촬영/녹화 날짜입니다";
  return time < Date.parse(MIN_RECORDED_DATE) || time > Date.now() + 24 * 60 * 60 * 1000
    ? "촬영/공개 날짜의 연도를 확인해 주세요. 1900년부터 오늘까지 넣을 수 있습니다."
    : "";
}
