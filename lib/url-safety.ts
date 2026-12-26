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
const BILIBILI_THUMB_HOST_RE = /^(?:[^.]+\.)?hdslb\.com$/i;
// Bilibili 다국어 공유 링크(/zh-Hans/video/BV..., /zh-Hant/..., /en/...)는
// yt-dlp의 BiliBili 추출기가 인식하지 못하고 generic으로 떨어지므로 언어 접두사만 제거한다.
const BILIBILI_LOCALE_PATH_RE =
  /^\/[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}(\/(?:video\/(?:BV[0-9A-Za-z]+|av\d+)|bangumi\/play\/(?:ep|ss)\d+)(?:\/.*)?)$/i;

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
