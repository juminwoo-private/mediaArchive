export const THUMBNAIL_WIDTHS = [96, 160, 256, 320, 384, 480, 640, 960, 1280] as const;

export function thumbnailWidth(value: string | null): number | null {
  return THUMBNAIL_WIDTHS.find(width => String(width) === value) ?? null;
}

/** width를 받아 줄인 사진을 주는 주소: 썸네일·대표 이미지·프로필 사진·룩북 사진 */
const RESIZABLE_IMAGE = /^\/api\/(?:(?:stream|quality-cover)\?|persons\/[^/?]+\/image(?:\?|$)|media\/[^/?]+\/outfits\/[^/?]+$)/;

export function responsiveThumbnailUrl(src: string, width: number, density?: number): string | null {
  if (!RESIZABLE_IMAGE.test(src)) return null;
  const url = new URL(src, "http://local");
  if (url.pathname === "/api/stream" && url.searchParams.get("type") !== "thumb") return null;
  if (url.searchParams.has("download")) return null;
  url.searchParams.set("width", String(width));
  if (density) url.searchParams.set("dpr", String(density));
  return url.pathname + url.search;
}

/** 브라우저가 표시 크기에 맞는 너비를 고르게 하는 srcset. 줄일 수 없는 주소면 undefined */
export function responsiveSrcSet(src: string): string | undefined {
  if (!responsiveThumbnailUrl(src, THUMBNAIL_WIDTHS[0])) return undefined;
  return THUMBNAIL_WIDTHS.map(width => `${responsiveThumbnailUrl(src, width)} ${width}w`).join(", ");
}

export function thumbnailDensity(value: string | null): number | null {
  return value === "1" || value === "2" || value === "3" ? Number(value) : null;
}

export function responsiveThumbnailVariant(src: string) {
  if (!src) return null;
  const url = new URL(src, "http://local");
  if (url.pathname !== "/api/quality-cover" &&
      (url.pathname !== "/api/stream" || url.searchParams.get("type") !== "thumb")) return null;
  const width = thumbnailWidth(url.searchParams.get("width"));
  return width ? { width, density: thumbnailDensity(url.searchParams.get("dpr")) } : null;
}
