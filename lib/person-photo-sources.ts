// 인물 사진 외부 수집·검색·안전 프록시 (서버 전용)
import dns from "node:dns/promises";
import { decodePage, isPrivateAddress, naverConfigured } from "@/lib/outfit-search";
import { validateExternalMediaUrl } from "@/lib/url-safety";
import { detectPhotoFormat, MAX_PERSON_PHOTO_BYTES, PersonPhotoError } from "@/lib/person-photos";
import type { WebPhotoCandidate } from "@/lib/person-photo-shared";

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 10_000;
// AVIF는 저장할 수 없으므로 달라고 하지 않는다 (형식을 골라 보내는 사이트가 AVIF를 주면 저장이 실패한다)
const IMAGE_ACCEPT = "image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** X/트위터 이미지는 최고화질 원본(name=orig)으로, 네이버 블로그 본문 사진은 큰 사본으로 승격한다 */
export function upgradeExternalPhotoUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.hostname.toLowerCase() === "pbs.twimg.com" && parsed.pathname.startsWith("/media/")) {
      parsed.searchParams.set("name", "orig");
      return parsed.toString();
    }
    if (parsed.hostname.toLowerCase() === "mblogthumb-phinf.pstatic.net") {
      return `https://postfiles.pstatic.net${parsed.pathname}?type=w3840`;
    }
    if (parsed.protocol === "http:" && /(?:^|\.)(?:pstatic\.net|hdslb\.com|twimg\.com)$/i.test(parsed.hostname)) {
      parsed.protocol = "https:";
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function defaultRefererFor(target: URL, explicitReferer?: string | null): string | undefined {
  if (explicitReferer) {
    const check = validateExternalMediaUrl(explicitReferer);
    if (check.ok) return check.url;
  }
  const host = target.hostname.toLowerCase();
  if (host.endsWith("pstatic.net") || host.endsWith("naver.net")) return "https://search.naver.com/";
  if (host.endsWith("daumcdn.net") || host.endsWith("kakaocdn.net")) return "https://search.daum.net/";
  if (host.endsWith("hdslb.com")) return undefined;
  return `${target.protocol}//${target.host}/`;
}

async function assertPublicHostname(hostname: string, lookupImpl = dns.lookup): Promise<void> {
  const clean = hostname.replace(/^\[|\]$/g, "");
  if (isPrivateAddress(clean)) {
    throw new PersonPhotoError("내부 네트워크 주소는 불러올 수 없습니다.", 400);
  }
  let records: { address: string }[];
  try {
    records = await lookupImpl(clean, { all: true, verbatim: true });
  } catch {
    throw new PersonPhotoError("호스트 주소를 확인할 수 없습니다.", 400);
  }
  if (!records.length || records.some(r => isPrivateAddress(r.address))) {
    throw new PersonPhotoError("허용되지 않은 네트워크 주소입니다.", 400);
  }
}

async function readBodyLimited(res: Response, maxBytes: number): Promise<Buffer> {
  const lengthHeader = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
    void res.body?.cancel().catch(() => {});
    throw new PersonPhotoError(`파일 크기가 제한(${Math.round(maxBytes / (1024 * 1024))}MB)을 초과했습니다.`, 413);
  }
  const reader = res.body?.getReader();
  if (!reader) return Buffer.from(await res.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => {});
      throw new PersonPhotoError(`파일 크기가 제한(${Math.round(maxBytes / (1024 * 1024))}MB)을 초과했습니다.`, 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c.buffer, c.byteOffset, c.byteLength)), total);
}

interface SafeFetchOptions {
  referer?: string | null;
  accept?: string;
  maxBytes: number;
  fetchImpl?: typeof fetch;
  lookupImpl?: typeof dns.lookup;
}

async function fetchPublicUrl(rawUrl: string, options: SafeFetchOptions): Promise<{ finalUrl: string; contentType: string; bytes: Buffer }> {
  const fetcher = options.fetchImpl ?? fetch;
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const checked = validateExternalMediaUrl(current);
    if (!checked.ok) throw new PersonPhotoError(checked.error, 400);
    const parsed = new URL(checked.url);
    await assertPublicHostname(parsed.hostname, options.lookupImpl);

    const referer = defaultRefererFor(parsed, hop === 0 ? options.referer : undefined);
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      Accept: options.accept ?? IMAGE_ACCEPT,
    };
    if (referer) headers.Referer = referer;

    let res: Response;
    try {
      res = await fetcher(parsed.toString(), {
        method: "GET",
        redirect: "manual",
        headers,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof PersonPhotoError) throw error;
      throw new PersonPhotoError("외부 서버에서 응답을 받지 못했습니다.", 502);
    }

    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => {});
      const location = res.headers.get("location");
      if (!location || !URL.canParse(location, parsed) || hop === MAX_REDIRECTS) {
        throw new PersonPhotoError("리다이렉트를 따라갈 수 없습니다.", 502);
      }
      current = new URL(location, parsed).toString();
      continue;
    }

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      throw new PersonPhotoError(`외부 이미지를 불러오지 못했습니다 (HTTP ${res.status}).`, 502);
    }

    const bytes = await readBodyLimited(res, options.maxBytes);
    return { finalUrl: parsed.toString(), contentType: res.headers.get("content-type") ?? "", bytes };
  }
  throw new PersonPhotoError("리다이렉트 횟수 제한을 초과했습니다.", 502);
}

/** 외부 이미지 URL을 안전하게 내려받아 매직 넘버까지 검증한다 */
export async function fetchSafeExternalImage(
  rawUrl: string,
  options?: { referer?: string | null; fetchImpl?: typeof fetch; lookupImpl?: typeof dns.lookup },
): Promise<{ bytes: Buffer; contentType: string; finalUrl: string }> {
  const upgraded = upgradeExternalPhotoUrl(rawUrl);
  const res = await fetchPublicUrl(upgraded, {
    referer: options?.referer,
    maxBytes: MAX_PERSON_PHOTO_BYTES,
    fetchImpl: options?.fetchImpl,
    lookupImpl: options?.lookupImpl,
  });
  const format = detectPhotoFormat(res.bytes);
  if (!format) {
    throw new PersonPhotoError("JPG, PNG, WebP, GIF 이미지가 아닙니다.", 415);
  }
  return { bytes: res.bytes, contentType: format.type, finalUrl: res.finalUrl };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/<[^>]+>/g, "");
}

function looksLikeNoiseImage(url: string): boolean {
  const path = url.toLowerCase().split(/[?#]/)[0];
  return (
    path.startsWith("data:")
    || /\.(?:svg|ico)$/.test(path)
    // 낱말이 따로 떨어져 있을 때만 거른다 ("iconic-look.jpg"·"cdn.pixels.com"은 사진이다)
    || /\/(?:icons?|logos?|emojis?|emoticons?|sprites?)\//.test(path)
    || /(?:^|[/_.-])(?:favicon|sprite|spacer|blank|pixel|tracking|analytics|emoji|emoticon|badge|icon|logo|1x1)(?:[_.\-\d][^/]*)?$/.test(path)
  );
}

function pickBestSrcsetUrl(srcset: string): string | null {
  let bestUrl: string | null = null;
  let bestScore = -1;
  // 주소 안에도 쉼표가 올 수 있어(예: /w_400,h_300/a.jpg) 쉼표로 자르지 않고 "주소 + 크기" 짝으로 읽는다
  for (const [, candidate, descriptor = ""] of srcset.matchAll(/(\S*[^\s,])(?:\s+([\d.]+[wx]))?\s*(?:,|$)/gi)) {
    const widthMatch = descriptor.match(/^(\d+)w$/i);
    const densityMatch = descriptor.match(/^([\d.]+)x$/i);
    const score = widthMatch ? Number(widthMatch[1]) : densityMatch ? Number(densityMatch[1]) * 1000 : 100;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = candidate;
    }
  }
  return bestUrl;
}

/** HTML 문서에서 고화질 이미지 후보 목록을 추출한다 (순수 함수 — 테스트 용이) */
export function extractImageCandidatesFromHtml(html: string, baseUrl: string): WebPhotoCandidate[] {
  const seen = new Set<string>();
  const results: WebPhotoCandidate[] = [];
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim().slice(0, 120) : "";

  const pushCandidate = (rawSrc: string | null | undefined, alt?: string, width?: number | null, height?: number | null) => {
    if (!rawSrc || results.length >= 24) return;
    const cleaned = decodeHtmlEntities(rawSrc.trim());
    if (!cleaned || looksLikeNoiseImage(cleaned)) return;
    let absolute: string;
    try {
      absolute = upgradeExternalPhotoUrl(new URL(cleaned, baseUrl).toString());
    } catch {
      return;
    }
    const checked = validateExternalMediaUrl(absolute);
    if (!checked.ok || seen.has(checked.url)) return;
    if (width && width < 160 && height && height < 160) return;
    seen.add(checked.url);
    results.push({
      title: alt?.trim().slice(0, 120) || pageTitle || "웹 이미지",
      imageUrl: checked.url,
      thumbnailUrl: checked.url,
      width: width ?? null,
      height: height ?? null,
      sourcePageUrl: baseUrl,
    });
  };

  // 1) OG / Twitter 대표 이미지 우선
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const raw = tag[0];
    const prop = raw.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!prop || !["og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"].includes(prop)) continue;
    const content = raw.match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
    pushCandidate(content, pageTitle);
  }

  // 2) 본문 <img> 태그 (data-original / data-src / srcset / src)
  for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
    const raw = tag[0];
    const attr = (name: string) => raw.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "is"))?.[2];
    const srcset = attr("data-srcset") || attr("srcset");
    const src = [srcset && pickBestSrcsetUrl(srcset), attr("data-original"), attr("data-lazy-src"), attr("data-src"), attr("src")]
      .find(value => value && !value.startsWith("data:"));
    const alt = attr("alt") ? decodeHtmlEntities(attr("alt")!) : "";
    const w = Number(attr("width") ?? "");
    const h = Number(attr("height") ?? "");
    pushCandidate(src, alt, Number.isFinite(w) && w > 0 ? w : null, Number.isFinite(h) && h > 0 ? h : null);
  }

  return results;
}

function photoTitleFromUrl(url: string): string {
  const name = new URL(url).pathname.split("/").pop() ?? "";
  // 옛 사이트의 EUC-KR 파일 이름(%C7%D1)은 풀 수 없어 이름 대신 "이미지"로 둔다
  try { return decodeURIComponent(name).slice(0, 120) || "이미지"; } catch { return "이미지"; }
}

/** 외부 URL이 직접 이미지면 단일 후보를, 웹페이지면 페이지 내 고화질 이미지 후보 목록을 반환한다 */
export async function extractImagesFromUrl(
  rawUrl: string,
  options?: { fetchImpl?: typeof fetch; lookupImpl?: typeof dns.lookup },
): Promise<{ kind: "image" | "page"; finalUrl: string; items: WebPhotoCandidate[] }> {
  // 네이버 블로그 PC 주소는 본문이 iframe 안에 있어 모바일 주소로 읽는다
  const upgraded = upgradeExternalPhotoUrl(rawUrl).replace(/^https?:\/\/blog\.naver\.com\//i, "https://m.blog.naver.com/");
  const res = await fetchPublicUrl(upgraded, {
    accept: `text/html,application/xhtml+xml,${IMAGE_ACCEPT}`,
    maxBytes: MAX_PERSON_PHOTO_BYTES,
    fetchImpl: options?.fetchImpl,
    lookupImpl: options?.lookupImpl,
  });

  if (detectPhotoFormat(res.bytes)) {
    return {
      kind: "image",
      finalUrl: res.finalUrl,
      items: [{
        title: photoTitleFromUrl(res.finalUrl),
        imageUrl: res.finalUrl,
        thumbnailUrl: res.finalUrl,
        width: null,
        height: null,
        sourcePageUrl: null,
      }],
    };
  }

  if (res.bytes.length > MAX_HTML_BYTES) {
    throw new PersonPhotoError("웹페이지 크기가 너무 커서 이미지를 추출할 수 없습니다.", 413);
  }
  const items = extractImageCandidatesFromHtml(decodePage(res.bytes, res.contentType), res.finalUrl);
  return { kind: "page", finalUrl: res.finalUrl, items };
}

export interface NaverImageSearchResult {
  configured: boolean;
  total: number;
  start: number;
  cached?: boolean;
  items: WebPhotoCandidate[];
}

const NAVER_CACHE_TTL_MS = 15 * 60 * 1000;
const NAVER_CACHE_MAX_ENTRIES = 100;
interface NaverSearchCacheState {
  entries: Map<string, { value: NaverImageSearchResult; at: number }>;
  pending: Map<string, Promise<NaverImageSearchResult>>;
  preferredEndpoint?: "hub" | "legacy";
}
const globalNaverSearch = globalThis as unknown as { __naverImageSearchCache?: NaverSearchCacheState };
const naverSearchState: NaverSearchCacheState = globalNaverSearch.__naverImageSearchCache ??= {
  entries: new Map(),
  pending: new Map(),
};

export function clearNaverImageSearchCache() {
  naverSearchState.entries.clear();
  naverSearchState.pending.clear();
  naverSearchState.preferredEndpoint = undefined;
}

export async function searchNaverImages(
  query: string,
  options?: { start?: number; display?: number; sort?: "sim" | "date"; filter?: "large" | "all"; fetchImpl?: typeof fetch; bypassCache?: boolean },
): Promise<NaverImageSearchResult> {
  if (!naverConfigured()) {
    return { configured: false, total: 0, start: 1, items: [] };
  }
  const q = query.trim();
  if (!q) return { configured: true, total: 0, start: 1, items: [] };

  const start = Math.max(1, Math.min(900, Math.floor(options?.start ?? 1)));
  const display = Math.max(1, Math.min(50, Math.floor(options?.display ?? 30)));
  const sort = options?.sort === "date" ? "date" : "sim";
  const filter = options?.filter === "all" ? "all" : "large";

  const useCache = !options?.bypassCache && !options?.fetchImpl;
  const cacheKey = `${q.toLowerCase()}|${start}|${display}|${sort}|${filter}`;
  if (useCache) {
    const cached = naverSearchState.entries.get(cacheKey);
    if (cached && Date.now() - cached.at < NAVER_CACHE_TTL_MS) {
      return { ...cached.value, cached: true };
    }
    const inflight = naverSearchState.pending.get(cacheKey);
    if (inflight) return inflight;
  }

  const runFetch = async (): Promise<NaverImageSearchResult> => {
    const params = new URLSearchParams({
      query: q,
      display: String(display),
      start: String(start),
      sort,
      filter,
    });

    const clientId = process.env.NAVER_CLIENT_ID!.trim();
    const clientSecret = process.env.NAVER_CLIENT_SECRET!.trim();
    const fetcher = options?.fetchImpl ?? fetch;

    const callHub = () => {
      const hubParams = new URLSearchParams(params);
      hubParams.set("format", "json");
      return fetcher(`https://naverapihub.apigw.ntruss.com/search/v1/image?${hubParams.toString()}`, {
        headers: {
          "X-NCP-APIGW-API-KEY-ID": clientId,
          "X-NCP-APIGW-API-KEY": clientSecret,
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    };
    const callLegacy = () => fetcher(`https://openapi.naver.com/v1/search/image?${params.toString()}`, {
      headers: {
        "X-Naver-Client-Id": clientId,
        "X-Naver-Client-Secret": clientSecret,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    // 이전에 성공한 엔드포인트가 있으면 먼저 호출해 불필요한 401 왕복을 줄인다.
    const firstKind = !options?.fetchImpl && naverSearchState.preferredEndpoint === "legacy" ? "legacy" : "hub";
    let res = firstKind === "hub" ? await callHub() : await callLegacy();
    if (res.ok && !options?.fetchImpl) {
      naverSearchState.preferredEndpoint = firstKind;
    } else if (res.status === 401 || res.status === 403) {
      void res.body?.cancel().catch(() => {});
      const secondKind = firstKind === "hub" ? "legacy" : "hub";
      res = secondKind === "hub" ? await callHub() : await callLegacy();
      if (res.ok && !options?.fetchImpl) {
        naverSearchState.preferredEndpoint = secondKind;
      }
    }
    if (!res.ok) {
      throw new PersonPhotoError(`네이버 이미지 검색에 실패했습니다 (HTTP ${res.status}).`, 502);
    }
    const data = (await res.json()) as {
      total?: number;
      start?: number;
      items?: { title?: string; link?: string; thumbnail?: string; sizewidth?: string; sizeheight?: string }[];
    };

    const seen = new Set<string>();
    const items: WebPhotoCandidate[] = [];
    for (const raw of data.items ?? []) {
      if (!raw?.link) continue;
      const upgraded = upgradeExternalPhotoUrl(raw.link);
      const checked = validateExternalMediaUrl(upgraded);
      if (!checked.ok || seen.has(checked.url)) continue;
      seen.add(checked.url);
      const thumbCheck = raw.thumbnail ? validateExternalMediaUrl(upgradeExternalPhotoUrl(raw.thumbnail)) : null;
      const width = Number(raw.sizewidth ?? "");
      const height = Number(raw.sizeheight ?? "");
      items.push({
        title: decodeHtmlEntities(raw.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || q,
        imageUrl: checked.url,
        thumbnailUrl: thumbCheck?.ok ? thumbCheck.url : checked.url,
        width: Number.isFinite(width) && width > 0 ? width : null,
        height: Number.isFinite(height) && height > 0 ? height : null,
        sourcePageUrl: null,
      });
    }

    const result: NaverImageSearchResult = {
      configured: true,
      total: Number.isFinite(data.total) ? Number(data.total) : items.length,
      start: Number.isFinite(data.start) ? Number(data.start) : start,
      cached: false,
      items,
    };
    if (useCache) {
      naverSearchState.entries.delete(cacheKey);
      naverSearchState.entries.set(cacheKey, { value: result, at: Date.now() });
      while (naverSearchState.entries.size > NAVER_CACHE_MAX_ENTRIES) {
        const oldest = naverSearchState.entries.keys().next().value;
        if (oldest === undefined) break;
        naverSearchState.entries.delete(oldest);
      }
    }
    return result;
  };

  if (!useCache) return runFetch();
  const work = runFetch().finally(() => {
    naverSearchState.pending.delete(cacheKey);
  });
  naverSearchState.pending.set(cacheKey, work);
  return work;
}
