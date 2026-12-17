export const chartDay = 24 * 60 * 60_000;
const noonKst = 3 * 60 * 60_000; // 12:00 KST = 03:00 UTC

/** Most recent daily check time. The page can allow time for the server to finish. */
export function chartCheckTime(now: number, delay = 0) {
  const offset = noonKst + delay;
  return Math.floor((now - offset) / chartDay) * chartDay + offset;
}

// Sunday–Saturday belongs to the month containing its Wednesday.
export function chartAnchor(date: string) {
  return date.length === 7 ? date : new Date(Date.parse(date) + 3 * chartDay).toISOString().slice(0, 10);
}

export function chartWeekLabel(date: string) {
  const [, month, day] = chartAnchor(date).split("-").map(Number);
  return `${month}월 ${Math.ceil(day / 7)}주차`;
}

export function nextChartPeriod(end: string, now: number) {
  const today = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  if (end.length === 7) {
    const [year, month] = end.split("-").map(Number);
    const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    return { label: next.slice(0, 4) + "년 " + Number(next.slice(5)) + "월", waiting: next < today.slice(0, 7) };
  }
  const start = new Date(Date.parse(end) + chartDay).toISOString().slice(0, 10);
  const last = new Date(Date.parse(end) + 7 * chartDay).toISOString().slice(0, 10);
  return { label: chartWeekLabel(start), waiting: last < today };
}
