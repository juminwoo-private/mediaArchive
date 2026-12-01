export interface AnniversaryMatch {
  kind: "birthday" | "debut";
  label: string;
  month: number;
  day: number;
  year: number | null;
  yearsCount: number | null;
  daysUntil: number;
}

const BIRTHDAY_LABEL = /출생|생일|생년월일|탄생|birthday/i;
const DEBUT_LABEL = /데뷔|결성|debut/i;
const MONTH_MAX_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isValidMonthDay(month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= MONTH_MAX_DAYS[month - 1];
}

function parseMonthDay(raw: string): { year: number | null; month: number; day: number } | null {
  const full = raw.match(/(\d{4})\s*[년.\-/]\s*(\d{1,2})\s*[월.\-/]\s*(\d{1,2})/);
  if (full) {
    const year = Number(full[1]);
    const month = Number(full[2]);
    const day = Number(full[3]);
    if (isValidMonthDay(month, day)) return { year, month, day };
    return null;
  }
  // "2012.05" 같은 연·월 표기를 월·일로 오해하지 않도록 4자리 연도 뒤 월-일 패턴은 제외한다.
  if (/^\s*\d{4}\s*[년.\-/]\s*\d{1,2}\s*\.?\s*$/.test(raw)) return null;
  const short = raw.match(/(?<!\d)(\d{1,2})\s*[월.\-/]\s*(\d{1,2})(?!\d)/);
  if (short) {
    const before = raw.slice(0, short.index ?? 0);
    if (/\d{4}\s*[년.\-/]\s*$/.test(before)) return null;
    const month = Number(short[1]);
    const day = Number(short[2]);
    if (isValidMonthDay(month, day)) return { year: null, month, day };
  }
  return null;
}

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

function resolveDayInYear(year: number, month: number, day: number): number {
  return month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
}

function resolveNextOccurrence(month: number, day: number, today: Date): { daysUntil: number; targetYear: number } {
  const startToday = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  let targetYear = today.getFullYear();
  let target = Date.UTC(targetYear, month - 1, resolveDayInYear(targetYear, month, day));
  if (target < startToday) {
    targetYear += 1;
    target = Date.UTC(targetYear, month - 1, resolveDayInYear(targetYear, month, day));
  }
  return { daysUntil: Math.round((target - startToday) / 86_400_000), targetYear };
}

/** 인물 프로필(나무위키 등)의 생일·데뷔일 항목을 파싱해 오늘 또는 7일 이내 기념일을 찾는다. */
export function detectAnniversaries(facts: readonly [string, string][], today = new Date()): AnniversaryMatch[] {
  const seen = new Set<string>();
  const matches: AnniversaryMatch[] = [];

  for (const [label, value] of facts) {
    const kind = BIRTHDAY_LABEL.test(label) ? "birthday" : DEBUT_LABEL.test(label) ? "debut" : null;
    if (!kind) continue;
    const parsed = parseMonthDay(value);
    if (!parsed) continue;
    const key = `${kind}:${parsed.month}-${parsed.day}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const { daysUntil, targetYear } = resolveNextOccurrence(parsed.month, parsed.day, today);
    if (daysUntil > 7) continue;

    const yearsCount = parsed.year && parsed.year >= 1950 && parsed.year <= targetYear
      ? targetYear - parsed.year
      : null;

    matches.push({
      kind,
      label: kind === "birthday" ? "생일" : "데뷔 기념일",
      month: parsed.month,
      day: parsed.day,
      year: parsed.year,
      yearsCount,
      daysUntil,
    });
  }

  return matches.sort((a, b) => a.daysUntil - b.daysUntil);
}
