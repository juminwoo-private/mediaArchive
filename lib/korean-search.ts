import { hasHangul, romanMatchKey } from "./korean-romanize";
import { COLLECTION_ALIAS_GROUPS } from "./person-collection-shared";

const INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const ALIASES = [
  ...COLLECTION_ALIAS_GROUPS,
  ["fromis_9", "fromis9", "fromis 9", "프로미스나인", "프로미스 나인"],
  ["newjeans", "new jeans", "뉴진스"],
  ["(g)i-dle", "i-dle", "gidle", "아이들", "여자아이들", "(여자)아이들"],
  ["twice", "트와이스"],
  ["blackpink", "black pink", "블랙핑크"],
  ["red velvet", "레드벨벳"],
  ["we go", "wego", "위고", "위 고"],
  ["magnetic", "마그네틱"],
  ["cherish", "체리시"],
  ["super shy", "supershy", "슈퍼샤이", "슈퍼 샤이"],
  ["lucky girl syndrome", "럭키걸 신드롬", "럭키걸신드롬"],
  ["wannabe", "워너비"],
] as const;
const aliasKey = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const aliasGroups = new Map(ALIASES.flatMap(group => group.map(name => [aliasKey(name), group] as const)));
const aliasText = (value: string) => "|" + (value.normalize("NFKC").toLowerCase().match(/[가-힣]+|[a-z0-9]+|[\p{L}\p{N}]+/gu) ?? []).join("|") + "|";

export const normalizeText = (value: string) => value.normalize("NFC").toLowerCase();

export type SearchTerm = { any: string[]; exclude: boolean };
type Clause = { any: { text: string; literal: boolean }[]; exclude: boolean };

function readClauses(query: string): Clause[] {
  const clauses: Clause[] = [];
  for (const [, minus, body] of normalizeText(query).matchAll(/(-?)((?:"[^"]*"?|[^\s|"]+)?(?:\|(?:"[^"]*"?|[^\s|"]+)?)*)/g)) {
    const any = Array.from(body.matchAll(/"([^"]*)"?|([^|"]+)/g), ([, quote, word]) => ({
      text: (quote ?? word).trim(), literal: quote !== undefined,
    })).filter(part => part.text);
    if (any.length) clauses.push({ any, exclude: minus === "-" });
  }
  return clauses;
}

export function parseSearchQuery(query: string): SearchTerm[] {
  return readClauses(query).map(({ any, exclude }) => ({ any: any.map(part => part.text), exclude }));
}

type SearchKeyKind = "text" | "initials" | "aliases" | "roman";
export type SearchKey = { kind: SearchKeyKind; text: string };
export type SearchClause = { any: SearchKey[]; exclude: boolean };

function initialsText(value: string) {
  return value.normalize("NFC").replace(/\s/g, "").replace(/[가-힣\u1100-\u1112]/g, char => {
    const code = char.charCodeAt(0);
    return INITIALS[code < 0xac00 ? code - 0x1100 : Math.floor((code - 0xac00) / 588)];
  });
}

const initialAliasGroups = new Map<string, Set<string>>();
for (const group of ALIASES) {
  for (const alias of group.filter(name => /^[가-힣\s]+$/.test(name))) {
    const initials = initialsText(alias);
    const related = initialAliasGroups.get(initials) ?? new Set<string>();
    for (const name of group) related.add(name);
    initialAliasGroups.set(initials, related);
  }
}

function expandTerm({ text, literal }: Clause["any"][number]): SearchKey[] {
  const keys: SearchKey[] = [{ kind: "text", text }];
  if (!literal) {
    const initial = text.replace(/\s/g, "").normalize("NFKD");
    const isInitials = /^[\u1100-\u1112]+$/u.test(initial);
    const initialKey = isInitials ? initialsText(initial) : "";
    if (initialKey) keys.push({ kind: "initials", text: initialKey });
    const group = isInitials ? initialAliasGroups.get(initialKey) : aliasGroups.get(aliasKey(text));
    if (group) {
      for (const alias of group) keys.push({ kind: "aliases", text: aliasText(alias) });
    }
    if (/^[a-z][a-z0-9 .'-]{2,}$/i.test(text)) keys.push({ kind: "roman", text: romanMatchKey(text) });
  }
  return keys;
}

export function searchKeys(value: string): SearchKey[] {
  const text = normalizeText(value);
  if (!text) return [];
  const keys: SearchKey[] = [{ kind: "text", text }];
  if (/[\p{Script=Hangul}]/u.test(text)) keys.push({ kind: "initials", text: initialsText(text) });
  if (/[\p{L}\p{N}]/u.test(text)) keys.push({ kind: "aliases", text: aliasText(text) });
  if (hasHangul(text)) keys.push({ kind: "roman", text: romanMatchKey(text) });
  return keys;
}

export function matchesSearchClauses(values: string[], clauses: SearchClause[]): boolean {
  const keys = values.flatMap(searchKeys);
  return clauses.every(clause => clause.any.some(wanted =>
    keys.some(key => key.kind === wanted.kind && key.text.includes(wanted.text)),
  ) !== clause.exclude);
}

type NaturalResolution = "sd" | "fhd" | "qhd" | "uhd";
type NaturalWatchState = "unwatched" | "watching" | "watched";

const resolutionTerms: Readonly<Record<string, NaturalResolution>> = {
  "4k": "uhd", "4k이상": "uhd", "2160p": "uhd", "uhd": "uhd",
  "1440p": "qhd", "qhd": "qhd", "1080p": "fhd", "fhd": "fhd", "720p": "sd", "720p이하": "sd",
};
const watchTerms: Readonly<Record<string, NaturalWatchState>> = {
  "안본": "unwatched", "안봤던": "unwatched", "미시청": "unwatched",
  "보는중": "watching", "시청중": "watching", "다본": "watched", "시청완료": "watched",
};

export function compileMediaSearch(query: string, { now = Date.now(), naturalFilters = true } = {}) {
  const clauses = readClauses(query);
  const search: SearchClause[] = [];
  let res: NaturalResolution | undefined;
  let watched: NaturalWatchState | undefined;
  let created: { from: Date; until: Date } | undefined;
  for (let index = 0; index < clauses.length && search.length < 30; index++) {
    const clause = clauses[index];
    if (clause.any.length === 1 && !clause.any[0].literal) {
      const phrases = [clause.any[0].text];
      for (const next of clauses.slice(index + 1, index + 3)) {
        if (next.exclude || next.any.length !== 1 || next.any[0].literal) break;
        phrases.push(phrases.at(-1) + " " + next.any[0].text);
      }
      let consumed = false;
      for (let span = phrases.length - 1; span >= 0; span--) {
        const phrase = phrases[span];
        const compact = phrase.replace(/\s/g, "");
        if (naturalFilters && !clause.exclude && Object.hasOwn(resolutionTerms, compact)) {
          res ??= resolutionTerms[compact];
        } else if (naturalFilters && !clause.exclude && Object.hasOwn(watchTerms, compact)) {
          watched ??= watchTerms[compact];
        } else if (naturalFilters && !clause.exclude && /^(지난주|최근일주일|최근7일)$/.test(compact)) {
          created = { from: new Date(now - 7 * 86400_000), until: new Date(now) };
        } else if (!clause.exclude && span > 0 && aliasGroups.has(aliasKey(phrase))) {
          search.push({ any: expandTerm({ text: phrase, literal: false }), exclude: clause.exclude });
        } else {
          continue;
        }
        index += span;
        consumed = true;
        break;
      }
      if (consumed) continue;
    }
    search.push({ any: clause.any.slice(0, 20).flatMap(expandTerm), exclude: clause.exclude });
  }
  return { clauses: search, res, watched, created };
}
