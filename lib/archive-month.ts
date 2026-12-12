const KST = 9 * 3600_000;

export function archiveMonth(date: Date) {
  return new Date(date.getTime() + KST).toISOString().slice(0, 7);
}

export function archiveRange(month: string) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[012])$/.test(month)) return null;
  const [year, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(year, m - 1, 1) - KST), lt: new Date(Date.UTC(year, m, 1) - KST) };
}

export function archivePeriods(rows: { recordedAt: Date | null; createdAt: Date }[]) {
  const months = new Map<string, number>();
  for (const row of rows) {
    const month = archiveMonth(row.recordedAt ?? row.createdAt);
    if (archiveRange(month)) months.set(month, (months.get(month) ?? 0) + 1);
  }
  return [...months.keys()].sort().map(month => ({ month, count: months.get(month)! }));
}
