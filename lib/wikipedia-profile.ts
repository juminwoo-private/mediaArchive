// 위키백과(MediaWiki) 공개 API에서 인물·그룹 소개, 정보 상자, 구성원, 대표 사진 주소를 가져온다 (서버 전용).
import { MAX_PERSON_IMAGE_BYTES, PERSON_IMAGE_FORMATS } from "@/lib/media-files";
import {
  decodeEntities,
  downloadWikiImage,
  findTables,
  isWikiImageUrl,
  normalizeWikipediaUrl,
  type Fact,
  type WikiMember,
  type WikiProfile,
} from "@/lib/namu-wiki";

const API_TIMEOUT_MS = 15_000;
const MAX_FACTS = 30;
const MAX_SUMMARY = 800;
const WIKIPEDIA_USER_AGENT = "MediaArchive/1.0 (local personal archive)";
const PERFORMER_HINT_RE = /\((?:가수|음악 그룹|걸그룹|보이그룹|아이돌|배우|밴드|듀오)\)/;
const MEMBER_ROW_RE = /^(구성원|멤버|현재 멤버|Members)$/i;

function cleanWikiText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, "")
      .replace(/[\r\n]+/g, " ")
      .replace(/<br\b[^>]*>/gi, "\n")
      .replace(/<\/(div|p|li|dd|dt)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\[(\d+|편집|[a-z]|주\s*\d+)\]/gi, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function readAttr(attrs: string, name: string): string {
  return decodeEntities(attrs.match(new RegExp(`\\b${name}=['"]([^'"]*)['"]`, "i"))?.[1] ?? "");
}

function extractMembersFromCell(html: string, host: string): WikiMember[] {
  const members: WikiMember[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1];
    if (/\bclass=['"][^'"]*\bnew\b/i.test(attrs)) continue;
    const href = readAttr(attrs, "href");
    if (!href || href.startsWith("#")) continue;
    const candidate = href.startsWith("/wiki/") ? `https://${host}${href}` : href.startsWith("//") ? `https:${href}` : href;
    const wikiUrl = normalizeWikipediaUrl(candidate);
    if (!wikiUrl) continue;
    const pathname = new URL(wikiUrl).pathname;
    if (/^\/wiki\/(?:File|파일|Special|특수|Wikipedia|위키백과|Help|도움말|Template|틀):/i.test(decodeURIComponent(pathname))) continue;
    const name = cleanWikiText(match[2]).replace(/\n/g, " ").trim();
    if (!name || name.length > 40 || /^\d+$/.test(name)) continue;
    if (!members.some(m => m.name === name) && members.length < 50) {
      members.push({ name, wikiUrl, birthDate: "", nationality: "", position: "" });
    }
  }
  return members;
}

/** 위키백과 정보 상자(infobox) HTML에서 프로필 항목과 구성원을 추출한다 */
export function parseWikipediaInfobox(html: string, lang: "ko" | "en" = "ko"): { facts: Fact[]; members: WikiMember[] } {
  const host = `${lang}.wikipedia.org`;
  const infobox = findTables(html).find(table => /^<table\b[^>]*\bclass=['"][^'"]*\binfobox\b/i.test(table));
  if (!infobox) return { facts: [], members: [] };

  const facts: Fact[] = [];
  const members: WikiMember[] = [];
  for (const row of infobox.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
    const th = row.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i)?.[1];
    const td = row.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i)?.[1];
    if (!th || !td) continue;
    const label = cleanWikiText(th).replace(/\n/g, " ").slice(0, 30);
    const value = cleanWikiText(td).slice(0, 300);
    if (label && label.length <= 30 && /[\p{L}\p{N}]/u.test(value) && facts.length < MAX_FACTS) {
      facts.push([label, value]);
    }
    if (MEMBER_ROW_RE.test(label) && members.length === 0) {
      members.push(...extractMembersFromCell(td, host));
    }
  }
  return { facts, members };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": WIKIPEDIA_USER_AGENT, Accept: "application/json", "Accept-Language": "ko-KR,ko;q=0.9" },
    redirect: "follow",
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (!res.ok) {
    if (res.status === 404) throw new Error("위키백과에서 해당 문서를 찾지 못했습니다");
    throw new Error(`위키백과가 응답하지 않습니다 (${res.status})`);
  }
  return res.json() as Promise<T>;
}

async function firstUsableWikiImage(candidates: (string | undefined)[]): Promise<string | null> {
  for (const raw of candidates) {
    if (!raw) continue;
    const candidate = raw.startsWith("//") ? `https:${raw}` : raw;
    if (!isWikiImageUrl(candidate)) continue;
    const bytes = await downloadWikiImage(candidate).catch(() => null);
    if (bytes && bytes.length <= MAX_PERSON_IMAGE_BYTES && PERSON_IMAGE_FORMATS.some(f => f.test(bytes))) {
      return candidate;
    }
  }
  return null;
}

interface ParseApiResponse {
  error?: { code?: string };
  parse?: { title?: string; text?: string };
}

interface SummaryApiResponse {
  type?: string;
  extract?: string;
  thumbnail?: { source?: string };
  originalimage?: { source?: string };
  content_urls?: { desktop?: { page?: string } };
}

interface SearchApiResponse {
  query?: { search?: { title?: string }[] };
}

async function fetchWikipediaPage(host: "ko.wikipedia.org" | "en.wikipedia.org", title: string): Promise<(WikiProfile & { wikiUrl: string; pageType: string }) | null> {
  const lang = host.startsWith("en.") ? "en" : "ko";
  const parseUrl = `https://${host}/w/api.php?action=parse&page=${encodeURIComponent(title)}&redirects=1&prop=text&format=json&formatversion=2`;
  const parsedData = await fetchJson<ParseApiResponse>(parseUrl);
  if (parsedData.error || !parsedData.parse?.title) return null;

  const resolvedTitle = parsedData.parse.title;
  const summaryUrl = `https://${host}/api/rest_v1/page/summary/${encodeURIComponent(resolvedTitle.replace(/ /g, "_"))}`;
  const summaryData = await fetchJson<SummaryApiResponse>(summaryUrl).catch(() => ({} as SummaryApiResponse));
  const pageType = summaryData.type ?? "standard";
  const { facts, members } = parseWikipediaInfobox(parsedData.parse.text ?? "", lang);
  const summary = (summaryData.extract ?? "").trim().slice(0, MAX_SUMMARY);
  const imageUrl = pageType === "disambiguation"
    ? null
    : await firstUsableWikiImage([summaryData.thumbnail?.source, summaryData.originalimage?.source]);
  const desktopUrl = summaryData.content_urls?.desktop?.page ?? `https://${host}/wiki/${encodeURIComponent(resolvedTitle.replace(/ /g, "_"))}`;
  const wikiUrl = normalizeWikipediaUrl(desktopUrl) ?? `https://${host}/wiki/${encodeURIComponent(resolvedTitle.replace(/ /g, "_"))}`;

  return { wikiUrl, summary, facts, members, imageUrl, pageType };
}

function parseHostAndTitle(wikiUrl: string): { host: "ko.wikipedia.org" | "en.wikipedia.org"; title: string } | null {
  const normalized = normalizeWikipediaUrl(wikiUrl);
  if (!normalized) return null;
  const parsed = new URL(normalized);
  const host = parsed.hostname === "en.wikipedia.org" ? "en.wikipedia.org" : "ko.wikipedia.org";
  const rawTitle = parsed.pathname.slice("/wiki/".length);
  try {
    return { host, title: decodeURIComponent(rawTitle).replace(/_/g, " ") };
  } catch {
    return { host, title: rawTitle.replace(/_/g, " ") };
  }
}

/** 위키백과 문서 주소로 인물·그룹 소개, 정보 상자, 구성원, 사진 주소를 가져온다 */
export async function fetchWikipediaProfileByUrl(url: string): Promise<WikiProfile & { wikiUrl: string }> {
  const target = parseHostAndTitle(url);
  if (!target) throw new Error("위키백과 문서 주소(https://ko.wikipedia.org/wiki/…)를 확인해 주세요");
  const page = await fetchWikipediaPage(target.host, target.title);
  if (!page || (!page.summary && page.facts.length === 0 && page.members.length === 0)) {
    throw new Error("위키백과 문서에서 정보를 찾지 못했습니다");
  }
  return { wikiUrl: page.wikiUrl, summary: page.summary, facts: page.facts, members: page.members, imageUrl: page.imageUrl };
}

/** 인물·그룹 이름으로 한국어 위키백과를 검색해 첫 적절한 문서의 프로필을 가져온다 */
export async function fetchWikipediaProfileByQuery(query: string): Promise<WikiProfile & { wikiUrl: string }> {
  const trimmed = query.trim();
  if (!trimmed) throw new Error("검색할 인물이나 그룹 이름을 입력해 주세요");

  const searchUrl = `https://ko.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(trimmed)}&srlimit=6&format=json&formatversion=2`;
  const searchData = await fetchJson<SearchApiResponse>(searchUrl);
  const titles = (searchData.query?.search ?? []).map(item => item.title).filter((t): t is string => Boolean(t));
  if (!titles.length) throw new Error("위키백과에서 일치하는 인물·그룹 문서를 찾지 못했습니다");

  const firstPage = await fetchWikipediaPage("ko.wikipedia.org", titles[0]);
  if (firstPage && firstPage.pageType !== "disambiguation" && (firstPage.summary || firstPage.facts.length > 0 || firstPage.members.length > 0)) {
    return { wikiUrl: firstPage.wikiUrl, summary: firstPage.summary, facts: firstPage.facts, members: firstPage.members, imageUrl: firstPage.imageUrl };
  }

  const remaining = titles.slice(1);
  const prioritized = [
    ...remaining.filter(title => PERFORMER_HINT_RE.test(title)),
    ...remaining.filter(title => !PERFORMER_HINT_RE.test(title)),
  ];
  for (const title of prioritized.slice(0, 4)) {
    const page = await fetchWikipediaPage("ko.wikipedia.org", title);
    if (page && page.pageType !== "disambiguation" && (page.summary || page.facts.length > 0 || page.members.length > 0)) {
      return { wikiUrl: page.wikiUrl, summary: page.summary, facts: page.facts, members: page.members, imageUrl: page.imageUrl };
    }
  }

  if (firstPage && (firstPage.summary || firstPage.facts.length > 0 || firstPage.members.length > 0)) {
    return { wikiUrl: firstPage.wikiUrl, summary: firstPage.summary, facts: firstPage.facts, members: firstPage.members, imageUrl: firstPage.imageUrl };
  }
  throw new Error("위키백과에서 일치하는 인물·그룹 문서를 찾지 못했습니다");
}
