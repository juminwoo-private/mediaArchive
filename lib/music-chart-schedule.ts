export const chartDay = 24 * 60 * 60_000;
const noonKst = 3 * 60 * 60_000; // 12:00 KST = 03:00 UTC

/** Most recent daily check time. The page can allow time for the server to finish. */
export function chartCheckTime(now: number, delay = 0) {
  const offset = noonKst + delay;
  return Math.floor((now - offset) / chartDay) * chartDay + offset;
}
