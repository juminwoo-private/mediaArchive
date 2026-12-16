const APP_ORIGIN = "https://archive.invalid";

function safeReturnPath(value: string | null): string | null {
  if (!value?.startsWith("/") || value.startsWith("//") || /[\u0000-\u001f\u007f]/.test(value)) return null;
  if (value.split(/[?#]/, 1)[0].includes("\\")) return null;
  const url = new URL(value, APP_ORIGIN);
  if (url.origin !== APP_ORIGIN || url.pathname.startsWith("//")) return null;
  if (/^\/(?:api|login|register)(?:\/|$)/i.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

export function loginHref(returnTo: string): string {
  const path = safeReturnPath(returnTo);
  return path && path !== "/" ? "/login?" + new URLSearchParams({ next: path }) : "/login";
}

export function loginDestination(params: URLSearchParams): string {
  const next = safeReturnPath(params.get("next"));
  if (next) return next;
  const artist = safeReturnPath(params.get("artist"));
  return artist && /^\/persons\/[^/?#]+(?:[?#].*)?$/.test(artist) ? artist : "/";
}
