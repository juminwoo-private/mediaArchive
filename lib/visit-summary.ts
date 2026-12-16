export interface VisitVideoFilter {
  since: number;
  until: number;
  artistId?: string;
}

export interface VisitSummaryResult {
  until: number;
  total: number;
  artists: { id: string; name: string; count: number }[];
}

export function visitTimestamp(value: string): number | undefined {
  const time = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(time) && time > 0 && time <= 8.64e15 ? time : undefined;
}
