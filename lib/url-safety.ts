export const ALLOWED_MEDIA_QUALITIES = new Set(["best", "1080p", "720p", "480p", "audio"]);

function decodeIpv4MappedSuffix(suffix: string): string | null {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(suffix)) return suffix;
  const hex = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (!hex) return null;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // IPv6 loopback / unique local / link-local (fe80::/10) / IPv4-mapped (::ffff:...)
  if (host.includes(":")) {
    if (
      host === "::" ||
      host === "::1" ||
      /^fe[89ab][0-9a-f]:/.test(host) ||
      host.startsWith("fc") ||
      host.startsWith("fd")
    ) {
      return true;
    }
    if (host.startsWith("::ffff:")) {
      const mapped = decodeIpv4MappedSuffix(host.slice("::ffff:".length));
      return mapped ? isPrivateOrLocalHost(mapped) : true;
    }
    return false;
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  return false;
}

const BILIBILI_HOST_RE = /^(?:www\.|m\.)?bilibili\.com$/i;
const BILIBILI_SHORT_HOST_RE = /^(?:www\.)?(?:b23\.tv|bili2233\.cn)$/i;
const BILIBILI_THUMB_HOST_RE = /^(?:[^.]+\.)?hdslb\.com$/i;
// Bilibili 다국어 공유 링크(/zh-Hans/video/BV..., /zh-Hant/..., /en/...)는
// yt-dlp의 BiliBili 추출기가 인식하지 못하고 generic으로 떨어지므로 언어 접두사만 제거한다.
const BILIBILI_LOCALE_PATH_RE =
  /^\/[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}(\/(?:video\/(?:BV[0-9A-Za-z]+|av\d+)|bangumi\/play\/(?:ep|ss)\d+)(?:\/.*)?)$/i;
const BILIBILI_MEDIA_PATH_RE =
  /^\/(?:video\/(?:BV[0-9A-Za-z]+|av\d+)|bangumi\/play\/(?:ep|ss)\d+)(?:\/.*)?$/i;

function normalizeParsedExternalMediaUrl(parsed: URL): URL {
  if (
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    BILIBILI_HOST_RE.test(parsed.hostname)
  ) {
    const match = parsed.pathname.match(BILIBILI_LOCALE_PATH_RE);
    if (match) {
      parsed.pathname = match[1];
    }
  }
  return parsed;
}

export function normalizeExternalMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  try {
    return normalizeParsedExternalMediaUrl(new URL(trimmed)).toString();
  } catch {
    return raw;
  }
}

/** b23.tv 등 Bilibili 모바일·공유 단축 링크인지 */
export function isBilibiliShortUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && BILIBILI_SHORT_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

function stripBilibiliShortTracking(parsed: URL): URL {
  normalizeParsedExternalMediaUrl(parsed);
  if (BILIBILI_HOST_RE.test(parsed.hostname) && BILIBILI_MEDIA_PATH_RE.test(parsed.pathname)) {
    const p = parsed.searchParams.get("p");
    const keepP = p && /^(?:[2-9]\d*|[1-9]\d+)$/.test(p) ? p : null;
    parsed.search = keepP ? `?p=${keepP}` : "";
    parsed.hash = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  }
  return parsed;
}

/**
 * Bilibili 단축 링크(b23.tv / bili2233.cn)를 최종 bilibili.com 주소로 풀어 언어 경로(/en/, /zh-Hans/ 등)와
 * 공유 추적 파라미터를 제거한다. 허용된 Bilibili 호스트로의 리다이렉트만 최대 3회까지 따라간다.
 */
export async function resolveExternalMediaUrl(
  raw: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<string> {
  const normalized = normalizeExternalMediaUrl(raw);
  if (!isBilibiliShortUrl(normalized)) return normalized;

  const fetcher = options?.fetchImpl ?? fetch;
  let current = normalized;
  for (let hop = 0; hop < 3; hop++) {
    if (!isBilibiliShortUrl(current)) break;
    const timeoutSignal = AbortSignal.timeout(8_000);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
    let res: Response;
    try {
      res = await fetcher(current, {
        method: "GET",
        redirect: "manual",
        signal,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
    } catch (error) {
      if (options?.signal?.aborted) throw error;
      return current;
    }
    void res.body?.cancel().catch(() => {});
    if (res.status < 300 || res.status >= 400) break;
    const location = res.headers.get("location");
    if (!location) break;
    let nextUrl: URL;
    try {
      nextUrl = new URL(location, current);
    } catch {
      break;
    }
    const checked = validateExternalMediaUrl(nextUrl.toString());
    if (!checked.ok) break;
    const parsedChecked = new URL(checked.url);
    if (!BILIBILI_HOST_RE.test(parsedChecked.hostname) && !BILIBILI_SHORT_HOST_RE.test(parsedChecked.hostname)) {
      break;
    }
    current = BILIBILI_HOST_RE.test(parsedChecked.hostname)
      ? stripBilibiliShortTracking(parsedChecked).toString()
      : parsedChecked.toString();
  }
  return normalizeExternalMediaUrl(current);
}

/** Referer가 붙으면 403으로 막는 Bilibili 썸네일 주소인지 */
export function isBilibiliThumbnailUrl(url: string): boolean {
  try {
    return BILIBILI_THUMB_HOST_RE.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Bilibili 썸네일 CDN(i0.hdslb.com 등)은 yt-dlp가 http://로 내려주지만 https://를 지원하므로
 * 혼합 콘텐츠 및 httpsOnly 검증 실패를 막기 위해 https://로 승격한다.
 */
export function normalizeExternalThumbnailUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" && BILIBILI_THUMB_HOST_RE.test(parsed.hostname)) {
      parsed.protocol = "https:";
      return parsed.toString();
    }
    return trimmed;
  } catch {
    return raw;
  }
}

export function validateExternalMediaUrl(
  raw: unknown,
  options?: { httpsOnly?: boolean },
): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "유효한 URL 문자열을 입력해 주세요." };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || trimmed.startsWith("-")) {
    return { ok: false, error: "올바르지 않은 URL 형식입니다." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "올바르지 않은 URL 형식입니다." };
  }

  const allowedProtocols = options?.httpsOnly ? ["https:"] : ["http:", "https:"];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return { ok: false, error: options?.httpsOnly ? "https:// 주소만 허용됩니다." : "http:// 또는 https:// 주소만 허용됩니다." };
  }

  if (parsed.username || parsed.password || isPrivateOrLocalHost(parsed.hostname)) {
    return { ok: false, error: "내부 네트워크나 허용되지 않은 호스트 주소는 사용할 수 없습니다." };
  }

  normalizeParsedExternalMediaUrl(parsed);
  return { ok: true, url: parsed.toString() };
}

export function isMissavUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      /(^|\.)missav\d*\.(com|ws|ai|live)$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}
