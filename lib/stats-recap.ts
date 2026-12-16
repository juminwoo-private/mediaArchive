export interface RecapProgress {
  updatedAt: Date;
  completed: boolean;
}

export interface RecapData {
  month: string;
  username: string;
  covers: string[];
  hiddenExcluded: boolean;
  activeDays: number;
  monthlyMinutes: number;
  monthlyCount: number;
  streak: number;
  topPersons: { name: string; count: number }[];
  badges: string[];
  peakPeriod: string | null;
  generatedDate: string;
}

export function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// WatchProgress retains the latest update per media, not individual play events.
// Use server calendar dates consistently with VisitDay, including across DST.
export function aggregateRecap(progress: RecapProgress[], now: Date, streak: number) {
  const dailyCounts: Record<string, number> = {};
  for (let offset = 34; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    dailyCounts[dateKey(date)] = 0;
  }
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthly = progress.filter(row => row.updatedAt >= monthStart && row.updatedAt <= now);
  const periods = ["새벽", "오전", "오후", "심야"];
  const periodCounts = [0, 0, 0, 0];
  for (const row of progress) {
    const key = dateKey(row.updatedAt);
    if (key in dailyCounts && row.updatedAt <= now) dailyCounts[key]++;
  }
  for (const row of monthly) periodCounts[Math.floor(row.updatedAt.getHours() / 6)]++;
  const peakIndex = periodCounts.indexOf(Math.max(...periodCounts));
  const peakPeriod = monthly.length ? periods[peakIndex] : null;
  const badges: string[] = [];
  if (streak >= 7) badges.push("매일 출석 마스터");
  if (progress.filter(row => row.completed).length >= 20) badges.push("정주행 수집가");
  if (peakPeriod === "새벽" || peakPeriod === "심야") badges.push("새벽 감성 직캠러");
  if (monthly.length && !badges.length) badges.push("나만의 취향 수집가");
  return {
    dailyCounts,
    monthlyCount: monthly.length,
    activeDays: new Set(monthly.map(row => dateKey(row.updatedAt))).size,
    peakPeriod,
    badges: badges.slice(0, 2),
    month: dateKey(now).slice(0, 7),
    generatedDate: dateKey(now),
  };
}
