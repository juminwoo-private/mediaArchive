// 나무위키 문서에서 인물 소개·프로필 표·대표 사진 주소를 뽑는다 (서버 전용).
// 나무위키는 공개 API가 없어 HTML을 읽는다. 클래스 이름은 자주 바뀌므로 쓰지 않고
// <strong>라벨</strong> 칸 + 값 칸으로 된 표 줄, "개요" 문단, 이미지 주소 형식만 본다.
import { MAX_PERSON_IMAGE_BYTES, PERSON_IMAGE_FORMATS } from "@/lib/media-files";

const PAGE_TIMEOUT_MS = 15_000;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_FACTS = 30;
const MAX_SUMMARY = 800;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

export type Fact = [label: string, value: string];

export interface WikiProfile {
  summary: string;
  facts: Fact[];
  /** 대표 사진 주소 (i.namu.wiki). 없으면 null */
  imageUrl: string | null;
}

/** https://namu.wiki/w/문서 형식만 받는다 (다른 주소로 서버가 요청하지 않도록) */
export function normalizeNamuUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "namu.wiki" || !url.pathname.startsWith("/w/") || url.pathname.length <= 3) return null;
    return `https://namu.wiki${url.pathname}`;
  } catch {
    return null;
  }
}

/** 나무위키 이미지 서버 주소만 허용 */
export function isNamuImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "i.namu.wiki";
  } catch {
    return false;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

/** HTML 조각 → 읽을 수 있는 글자 (줄바꿈 유지, 각주 [1]·[편집] 제거) */
function toText(html: string): string {
  return decodeEntities(
    html
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\b[^>]*>/gi, "\n")
      .replace(/<\/(div|p|li|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\[(\d+|편집|[a-z])\]/gi, "")
    .replace(/\[ ?펼치기 · 접기 ?\]|⠀/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** 프로필 표: 첫 칸이 <strong>라벨</strong>뿐인 줄. rowspan으로 이어지는 줄은 앞 라벨 값에 붙인다 */
function parseFacts(html: string): Fact[] {
  const facts: Fact[] = [];
  let continuation = 0;
  for (const row of html.match(/<tr[\s>][\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)];
    const labelCell = cells.length >= 2 ? cells[0] : null;
    const labelHtml = labelCell?.[2].trim() ?? "";
    const isLabel = labelCell && /<strong[^>]*>[\s\S]*<\/strong>/i.test(labelHtml) && toText(labelHtml.replace(/<strong[^>]*>[\s\S]*?<\/strong>/gi, "")) === "";
    if (isLabel) {
      const label = toText(labelHtml).replace(/\n/g, " ").slice(0, 30);
      const value = toText(cells.slice(1).map(c => c[2]).join("\n")).slice(0, 300);
      // 링크 칸처럼 아이콘만 있고 글자가 없는 값("｜｜")은 뺀다
      if (label && label.length <= 20 && /[\p{L}\p{N}]/u.test(value)) facts.push([label, value]);
      continuation = Math.max(0, Number(labelCell[1].match(/rowspan=['"]?(\d+)/i)?.[1] ?? 1) - 1);
    } else if (continuation > 0 && cells.length === 1 && facts.length) {
      const last = facts[facts.length - 1];
      last[1] = `${last[1]}\n${toText(cells[0][2])}`.slice(0, 300);
      continuation--;
    }
    if (facts.length >= MAX_FACTS) break;
  }
  return facts;
}

/** "개요" 제목 다음 문단 (다음 제목 전까지). 없으면 og:description */
function parseSummary(html: string): string {
  const heading = html.search(/<span id=['"]개요['"]/);
  if (heading >= 0) {
    const start = html.indexOf("</h2>", heading);
    const rest = start >= 0 ? html.slice(start + 5) : "";
    const end = rest.search(/<h[2-4][\s>]/i);
    const text = toText(end >= 0 ? rest.slice(0, end) : rest.slice(0, 20_000));
    if (text) return text.slice(0, MAX_SUMMARY);
  }
  const og = html.match(/<meta property=['"]og:description['"] content=['"]([^'"]*)['"]/i)?.[1];
  return og ? decodeEntities(og).trim().slice(0, MAX_SUMMARY) : "";
}

/**
 * 사진 후보: 프로필 표 안의 사진들(국기 제외, 문서 순서), 그다음 og:image.
 * 그룹 문서는 표 첫 사진이 SVG 로고인 경우가 많아 실제 형식은 fetchNamuProfile이 받아 보고 고른다
 */
function parseImages(html: string, tableHtml: string): string[] {
  const inTable = [...tableHtml.matchAll(/<noscript>\s*<img([^>]*)>/gi)]
    .filter(m => !/alt=['"][^'"]*국기/.test(m[1]))
    .map(m => m[1].match(/src=['"](\/\/i\.namu\.wiki\/[^'"]+)['"]/i)?.[1]);
  const og = html.match(/<meta property=['"]og:image['"] content=['"](\/\/i\.namu\.wiki\/[^'"]+)['"]/i)?.[1];
  // 표에는 SNS 아이콘 등 작은 그림도 많아 앞쪽 몇 개만 보고, og:image는 항상 마지막 후보로
  return [...new Set([...inTable.slice(0, MAX_TABLE_IMAGES), og].filter((src): src is string => Boolean(src)))].map(src => `https:${src}`);
}

const MAX_TABLE_IMAGES = 3;

/** 표마다 <table>…</table> 범위 (표 안에 표가 들어 있어도 짝을 맞춘다), 문서 순서대로 */
function findTables(html: string): string[] {
  const ranges: { start: number; end: number }[] = [];
  const open: number[] = [];
  for (const tag of html.matchAll(/<(\/?)table[\s>]/gi)) {
    if (!tag[1]) open.push(tag.index);
    else if (open.length) ranges.push({ start: open.pop()!, end: tag.index + "</table>".length });
  }
  return ranges.sort((a, b) => a.start - b.start).map(r => html.slice(r.start, r.end));
}

// 프로필 표에 자주 나오는 라벨. 문서 위쪽의 "관련 문서" 틀(유닛·활동·콘텐츠…)과 구분하는 데 쓴다
const PROFILE_LABELS = new Set([
  "본명", "이름", "출생", "사망", "국적", "본관", "신체", "가족", "학력", "종교", "병역", "MBTI", "별명", "좌우명",
  "소속사", "소속 그룹", "소속 유닛", "포지션", "데뷔", "데뷔일", "데뷔 음반", "활동 기간", "직업", "장르", "리더", "유통사", "팬덤",
]);

export function parseNamuPage(html: string): Omit<WikiProfile, "imageUrl"> & { imageUrls: string[] } {
  // 알려진 프로필 라벨이 가장 많은 표 (같으면 앞쪽). 하나도 없으면 라벨 줄이 4개 이상인 첫 표, 그것도 없으면 라벨 줄이 가장 많은 표
  const tables = findTables(html).map(table => {
    const facts = parseFacts(table);
    return { html: table, facts, known: facts.filter(([label]) => PROFILE_LABELS.has(label)).length };
  });
  const empty = { html: "", facts: [] as Fact[], known: 0 };
  const byKnown = tables.reduce((a, b) => (b.known > a.known ? b : a), empty);
  const best = byKnown.known > 0 ? byKnown
    : tables.find(t => t.facts.length >= 4) ?? tables.reduce((a, b) => (b.facts.length > a.facts.length ? b : a), empty);
  return { summary: parseSummary(html), facts: best.facts, imageUrls: parseImages(html, best.html) };
}

async function fetchLimited(url: string, accept: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: accept, "Accept-Language": "ko-KR,ko;q=0.9" },
    redirect: "error",
    signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(res.status === 404 ? "나무위키에 없는 문서입니다" : `나무위키가 응답하지 않습니다 (${res.status})`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_PAGE_BYTES) throw new Error("문서가 너무 큽니다");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_PAGE_BYTES) throw new Error("문서가 너무 큽니다");
  return bytes;
}

/** 문서를 받아 소개·프로필 표·사진 주소를 돌려준다 */
export async function fetchNamuProfile(url: string): Promise<WikiProfile> {
  const html = (await fetchLimited(url, "text/html")).toString("utf8");
  const { imageUrls, ...profile } = parseNamuPage(html);
  if (!profile.summary && profile.facts.length === 0) throw new Error("문서에서 정보를 찾지 못했습니다. 직접 입력해 주세요");
  return { ...profile, imageUrl: await firstUsableImage(imageUrls) };
}

/** 후보를 차례로 받아 프로필 사진으로 저장할 수 있는(JPG·PNG·WebP, 5MB 이하) 첫 주소. SVG 로고 등은 건너뛴다 */
async function firstUsableImage(urls: string[]): Promise<string | null> {
  for (const url of urls) {
    const bytes = await downloadNamuImage(url).catch(() => null);
    if (bytes && bytes.length <= MAX_PERSON_IMAGE_BYTES && PERSON_IMAGE_FORMATS.some(f => f.test(bytes))) return url;
  }
  return null;
}

/** 나무위키 이미지 받기 (i.namu.wiki만) */
export async function downloadNamuImage(url: string): Promise<Buffer> {
  if (!isNamuImageUrl(url)) throw new Error("나무위키 사진 주소가 아닙니다");
  return fetchLimited(url, "image/*");
}
