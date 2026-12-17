export const THUMBNAIL_WIDTHS = [96, 160, 256, 320, 384, 480, 640, 960, 1280] as const;

export function thumbnailWidth(value: string | null): number | null {
  return THUMBNAIL_WIDTHS.find(width => String(width) === value) ?? null;
}

export function responsiveThumbnailUrl(src: string, width: number, density?: number): string | null {
  if (!src.startsWith("/api/stream?") && !src.startsWith("/api/quality-cover?")) return null;
  const url = new URL(src, "http://local");
  if (url.pathname === "/api/stream" && url.searchParams.get("type") !== "thumb") return null;
  if (url.searchParams.has("download")) return null;
  url.searchParams.set("width", String(width));
  if (density) url.searchParams.set("dpr", String(density));
  return url.pathname + url.search;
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
