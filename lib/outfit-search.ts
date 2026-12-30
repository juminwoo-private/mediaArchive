// 착장 출처 찾기·확인 (서버 전용).
// 브랜드·상품명은 웹 문서에 그대로 적힌 근거 문장이 있고, 그 문장에 브랜드가 들어 있고,
// 그 문서가 이 인물과 이 행사(또는 날짜)를 언급할 때만 "확인됨"으로 본다. 근거가 없으면 채우지 않는다.
import dns from "node:dns/promises";
import net from "node:net";
import { prisma } from "@/lib/prisma";
import { safeOutfitUrl, type OutfitItem } from "@/lib/outfits-shared";

export interface OutfitContext {
  title: string;
  /** 영상의 인물. "예지,류진"처럼 여러 명이 한 이름으로 저장된 경우 나눈다 */
  people: string[];
  /** YYYY-MM-DD. 제목의 260809 같은 날짜 → 없으면 촬영일 */
  date: string | null;
  wearerId?: string;
}

export interface SourcePage { url: string; title: string; text: string; imageUrl?: string; }
export interface RawOutfitItem { category: string; brand: string; product: string; price?: string; evidence: string; sourceUrl?: string; garmentId?: string; }

/** 문서에서 찾을 인물·행사·날짜 표기 (모두 normalizeText를 거친 값) */
export interface MatchTerms { people: string[]; events: string[]; dates: string[]; targetDate?: string | null; }

export async function outfitContextFor(media: { title: string; recordedAt: Date | null; personId: string | null }): Promise<OutfitContext> {
  const person = media.personId ? await prisma.person.findUnique({ where: { id: media.personId }, select: { name: true } }) : null;
  return buildOutfitContext(media.title, person?.name ?? "", media.recordedAt);
}

export function buildOutfitContext(title: string, personName: string, recordedAt: Date | null): OutfitContext {
  const people = personName.split(/[,，·&/]/).map(name => name.trim()).filter(Boolean);
  const recorded = recordedAt ? `${recordedAt.getFullYear()}-${String(recordedAt.getMonth() + 1).padStart(2, "0")}-${String(recordedAt.getDate()).padStart(2, "0")}` : null;
  return { title, people, date: titleDate(title) ?? recorded };
}

/** 직캠 제목의 앞자리 날짜(250704). 달·날이 맞지 않는 숫자는 무시한다 */
export function titleDate(title: string): string | null {
  for (const match of title.matchAll(/(?<!\d)(\d{2})(\d{2})(\d{2})(?!\d)/g)) {
    const [year, month, day] = [2000 + Number(match[1]), Number(match[2]), Number(match[3])];
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year >= 2010 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return `${year}-${match[2]}-${match[3]}`;
  }
  return null;
}

/** 대소문자·띄어쓰기·전각 문자·따옴표 모양 차이를 없앤다 (근거 문장 비교용) */
export function normalizeText(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s​-‍﻿]+/g, "");
}

function dateVariants(date: string): string[] {
  const [year, month, day] = date.split("-");
  const [m, d] = [Number(month), Number(day)];
  return [`${year}.${month}.${day}`, `${year}-${month}-${day}`, `${year}/${month}/${day}`, `${year}${month}${day}`, `${year.slice(2)}${month}${day}`, `${year}.${m}.${d}`, `${year}년${m}월${d}일`];
}

/** AI가 알려 준 다른 표기(영문 이름·행사명)는 영상 제목에 실제로 있을 때만 쓴다 */
export function matchTerms(context: OutfitContext, aliases: string[], eventNames: string[]): MatchTerms {
  const title = normalizeText(context.title);
  const inTitle = (value: string) => normalizeText(value).length >= 2 && title.includes(normalizeText(value));
  return {
    people: [...new Set([...context.people, ...(context.wearerId ? [] : aliases.filter(inTitle))].map(normalizeText))],
    events: [...new Set(eventNames.filter(inTitle).map(normalizeText))],
    dates: context.date ? dateVariants(context.date).map(normalizeText) : [],
    targetDate: context.date,
  };
}

const mentionsPerson = (text: string, terms: MatchTerms) => terms.people.some(name => text.includes(name));
const mentionsEvent = (text: string, terms: MatchTerms) => [...terms.events, ...terms.dates].some(value => text.includes(value));

/** 다른 멤버의 문장에 위쪽 인물 이름을 붙이지 않는다. 인물·상품은 같은 문장에서 확인한다. */
function personInStatement(evidence: string, brand: string, product: string, terms: MatchTerms): boolean {
  return evidence.split(/\n+|(?<=[.!?。])\s+/u).some(statement => {
    const text = normalizeText(statement);
    if (!text.includes(brand) || !text.includes(product) || !mentionsPerson(text, terms)) return false;
    // 명시적으로 다른 사람이 착용했다고 적힌 경우, 같은 문장에 대상 이름이 있어도 거절한다.
    const wearers = [...statement.matchAll(/([\p{L}]+)(?:은|는|이|가)\s*(?:입은|입었|착용|착장)|\b([A-Za-z][A-Za-z'-]*)\s+(?:wore|wears|wearing)\b|([\p{L}]+)(?:은|는|이|가)\s+[^.!?\n]{0,100}?(?:를|을)\s*(?:입었|착용했)/giu)];
    return wearers.every(match => terms.people.some(person => person === normalizeText(match[1] || match[2] || match[3])));
  });
}

function dateConflict(text: string, terms: MatchTerms): boolean {
  if (!terms.targetDate) return false;
  const fullDates = [...text.matchAll(/(?<!\d)(20\d{2})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})(?:일)?/g)];
  if (fullDates.some(match => `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}` !== terms.targetDate)) return true;
  const compact = [...text.matchAll(/(?<!\d)(\d{6}|20\d{6})(?!\d)/g)].map(match => titleDate(match[1].length === 8 ? match[1].slice(2) : match[1]));
  if (compact.some(date => date && date !== terms.targetDate)) return true;
  for (const match of text.matchAll(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2}\b/gi)) {
    const date = new Date(`${match[0]} UTC`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) !== terms.targetDate) return true;
  }
  const normalized = normalizeText(text);
  const targetYear = terms.targetDate.slice(0, 4);
  return terms.events.some(event => {
    const escaped = event.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return [...normalized.matchAll(new RegExp(`${escaped}(20\\d{2})|(20\\d{2})${escaped}`, "g"))].some(match => (match[1] || match[2]) !== targetYear);
  });
}

/** 같은 문서인지: 모바일(m.)·www·끝의 / 차이는 무시한다 (blog.naver.com은 m.blog로 읽으므로) */
function sameDocument(a: string, b: string): boolean {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    const host = (url: URL) => url.hostname.replace(/^(www|m)\./, "");
    const route = (url: URL) => url.pathname.replace(/\/+$/, "");
    return host(x) === host(y) && route(x) === route(y) && x.search === y.search;
  } catch { return false; }
}

/** 상품명은 번역하거나 만들어 낸 이름 대신 출처의 원문 표기로 검사한다. */
export function verifyItems(items: RawOutfitItem[], pages: SourcePage[], terms: MatchTerms): OutfitItem[] {
  const result: OutfitItem[] = [];
  for (const item of items) {
    const evidence = normalizeText(item.evidence);
    const brand = normalizeText(item.brand);
    const product = normalizeText(item.product);
    if (!brand || !product || evidence.length < 6 || !evidence.includes(brand) || !evidence.includes(product)) continue;
    // 출처는 근거 문장이 실제로 있는 문서다. AI가 적은 주소의 문서를 먼저 보고, 없으면 근거 문장이 있는 다른 문서를 쓴다
    // (Google 검색 출처는 중간 전달 주소라 AI가 적은 주소와 서버가 읽은 최종 주소가 대개 다르다)
    const found = pages.filter(page => normalizeText(page.text).includes(evidence));
    const named = item.sourceUrl ? found.filter(page => sameDocument(page.url, item.sourceUrl!)) : [];
    const matches = named.length ? named : found;
    for (const page of matches) {
      const body = normalizeText(page.text);
      const position = body.indexOf(evidence);
      const localContext = `${page.title}\n${body.slice(Math.max(0, position - 160), position)}\n${item.evidence}`;
      const reason = !personInStatement(item.evidence, brand, product, terms) ? "상품 근거 문장에서 착용 인물을 확인하지 못했습니다."
        : dateConflict(localContext, terms) ? "출처의 착용 날짜·행사 연도가 영상과 다릅니다."
        : !mentionsEvent(normalizeText(`${page.title}\n${item.evidence}`), terms) ? "상품 근거에서 행사 또는 전체 날짜를 확인하지 못했습니다." : "";
      const price = item.price?.trim().slice(0, 200);
      // 다른 상품의 가격과 페이지 대표 이미지를 제품 상세에 붙이지 않는다.
      const priceStatement = item.evidence.split(/\n+|(?<=[.!?。])\s+/u).find(statement => {
        const text = normalizeText(statement);
        if (!price || !text.includes(brand)) return false;
        const productEnd = text.indexOf(product) + product.length;
        const priceStart = text.indexOf(normalizeText(price), productEnd);
        // 상품 바로 뒤의 가격만 인정한다. 같은 문장의 신발 가격 등은 제외한다.
        return text.includes(product) && priceStart >= productEnd && priceStart - productEnd <= 24
          && /^[():：,\-–—]*$/.test(text.slice(productEnd, priceStart));
      });
      result.push({ origin: "web", category: item.category.trim().slice(0, 40), brand: item.brand.trim().slice(0, 200), product: item.product.trim().slice(0, 200),
        ...(priceStatement && !reason ? { price } : {}), sourceUrl: page.url, sourceTitle: page.title.slice(0, 160), verified: !reason,
        evidence: item.evidence.trim(), ...(reason ? { verificationReason: reason } : {}), ...(item.garmentId ? { garmentId: item.garmentId } : {}) });
    }
  }
  return result.sort((a, b) => Number(b.verified) - Number(a.verified)).filter((item, index, all) =>
    all.findIndex(other => other.garmentId === item.garmentId && normalizeText(other.brand) === normalizeText(item.brand) && normalizeText(other.product) === normalizeText(item.product)) === index);
}

// ── 문서 읽기 ───────────────────────────────────────────────────
// 검색 결과 주소는 외부에서 온 값이므로 이 PC·공유기·Tailscale 같은 내부 주소로는 요청하지 않는다 (넘겨주기마다 다시 확인)

const PAGE_MAX_BYTES = 2_000_000;
const PAGE_MAX_REDIRECTS = 4;

export function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith("::ffff:")) {
    const rest = v6.slice(7);
    if (net.isIPv4(rest)) return isPrivateAddress(rest);
    const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (!hex) return true;
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return isPrivateAddress(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
  }
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || /^fe[89ab][0-9a-f]:/.test(v6);
}

async function publicUrl(raw: string): Promise<URL | null> {
  if (!safeOutfitUrl(raw)) return null;
  const url = new URL(raw);
  if (url.port && url.port !== "80" && url.port !== "443") return null;
  // 블로그 본문은 PC 주소에서 iframe 안에 있어 모바일 주소로 읽는다
  if (url.hostname === "blog.naver.com") url.hostname = "m.blog.naver.com";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  return addresses.length && !addresses.some(entry => isPrivateAddress(entry.address)) ? url : null;
}

async function readLimited(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < PAGE_MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, PAGE_MAX_BYTES);
}

/** 한국 언론사 일부는 EUC-KR이라 머리글·meta의 문자셋을 따른다 */
export function decodePage(bytes: Uint8Array, contentType: string): string {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString("latin1");
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos|#39);/gi, (_, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16) || 32);
    if (lower.startsWith("#")) return String.fromCodePoint(Number(lower.slice(1)) || 32);
    return { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[lower] ?? " ";
  });
}

export function htmlToText(html: string): string {
  return decodeEntities(html
    .replace(/<(script|style|noscript|svg|template|title)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\b[^>]*>|<\/(p|div|li|h\d|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 60_000);
}

function pageTitle(html: string): string {
  const raw = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i)?.[1] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  return decodeEntities(raw).replace(/\s+/g, " ").trim();
}

function pageImage(html: string, page: URL): string | undefined {
  const raw = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)/i)?.[1]
    ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i)?.[1];
  if (!raw) return undefined;
  try { const url = new URL(decodeEntities(raw), page).toString(); return safeOutfitUrl(url) ? url : undefined; } catch { return undefined; }
}

/** 문서를 받아 글자만 남긴다. 내부 주소·HTML이 아닌 응답·너무 큰 문서·실패는 null */
export async function fetchSourcePage(raw: string): Promise<SourcePage | null> {
  let target = raw;
  for (let hop = 0; hop <= PAGE_MAX_REDIRECTS; hop++) {
    const url = await publicUrl(target);
    if (!url) return null;
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) MediaArchive/1.0", Accept: "text/html" },
    }).catch(() => null);
    if (!response) return null;
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      target = new URL(location, url).toString();
      continue;
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !/text\/(html|plain)/i.test(contentType)) return null;
    const html = decodePage(await readLimited(response), contentType);
    const imageUrl = pageImage(html, url);
    return { url: url.toString(), title: pageTitle(html) || url.hostname, text: htmlToText(html), ...(imageUrl ? { imageUrl } : {}) };
  }
  return null;
}

// ── 네이버 검색 ─────────────────────────────────────────────────

export const naverConfigured = () => Boolean(process.env.NAVER_CLIENT_ID?.trim() && process.env.NAVER_CLIENT_SECRET?.trim());

interface SearchHit { title: string; url: string; snippet: string; }

const plainText = (value: unknown) => typeof value === "string" ? decodeEntities(value.replace(/<[^>]+>/g, "")).trim() : "";

async function naverSearch(kind: "blog" | "news", query: string): Promise<SearchHit[]> {
  const response = await fetch(`https://openapi.naver.com/v1/search/${kind}.json?query=${encodeURIComponent(query)}&display=10&sort=sim`, {
    headers: { "X-Naver-Client-Id": process.env.NAVER_CLIENT_ID!.trim(), "X-Naver-Client-Secret": process.env.NAVER_CLIENT_SECRET!.trim() },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`네이버 검색에 실패했습니다. 키를 확인해 주세요 (HTTP ${response.status})`);
  const data = await response.json();
  const items: Record<string, unknown>[] = Array.isArray(data?.items) ? data.items : [];
  return items.flatMap(item => {
    const url = kind === "news" ? (item.originallink || item.link) : item.link;
    return typeof url === "string" && safeOutfitUrl(url) ? [{ title: plainText(item.title), url, snippet: plainText(item.description) }] : [];
  });
}

const OUTFIT_WORDS = ["착장", "의상", "패션", "코디", "브랜드", "outfit", "fashion"];
const FETCH_PAGES = 4;
const PROMPT_PAGES = 3;
const PROMPT_PAGE_CHARS = 6_000;

/**
 * 블로그·뉴스를 검색해 이 인물과 행사(날짜)를 언급한 문서만 읽어 온다.
 * 제목·요약으로 먼저 거르고(인물 + 행사·날짜·착장 단어) 앞쪽 몇 개만 받아, AI에는 인물이 나오는 부분만 보낸다.
 */
export async function findNaverPages(queries: string[], terms: MatchTerms): Promise<SourcePage[]> {
  if (!terms.people.length) return [];
  const results = await Promise.allSettled(queries.slice(0, 2).flatMap(query => [naverSearch("blog", query), naverSearch("news", query)]));
  const failed = results.find(result => result.status === "rejected");
  const hits = new Map<string, { hit: SearchHit; score: number }>();
  for (const result of results) if (result.status === "fulfilled") for (const hit of result.value) {
    const text = normalizeText(`${hit.title} ${hit.snippet}`);
    if (hits.has(hit.url) || !mentionsPerson(text, terms)) continue;
    const score = mentionsEvent(text, terms) ? 2 : OUTFIT_WORDS.some(word => text.includes(word)) ? 1 : 0;
    if (score) hits.set(hit.url, { hit, score });
  }
  if (!hits.size && failed?.status === "rejected") throw failed.reason;
  const ranked = [...hits.values()].sort((a, b) => b.score - a.score).slice(0, FETCH_PAGES);
  const pages = await Promise.all(ranked.map(({ hit }) => fetchSourcePage(hit.url)));
  return pages.filter((page): page is SourcePage => {
    if (!page) return false;
    const text = normalizeText(page.text);
    return mentionsPerson(text, terms) && mentionsEvent(text, terms);
  }).slice(0, PROMPT_PAGES);
}

/** AI에 보낼 부분: 인물이 처음 나오는 곳 앞뒤 */
export function promptExcerpt(page: SourcePage, terms: MatchTerms): string {
  const lower = page.text.normalize("NFKC").toLowerCase();
  const index = Math.min(...terms.people.map(name => lower.indexOf(name)).filter(position => position >= 0), page.text.length);
  const start = Math.max(0, (index === page.text.length ? 0 : index) - 1_500);
  return page.text.slice(start, start + PROMPT_PAGE_CHARS);
}
