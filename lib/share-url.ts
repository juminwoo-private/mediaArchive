export function publicShareOrigin() {
  try {
    const url = new URL(process.env.MEDIA_PUBLIC_URL ?? "");
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.origin;
  } catch {}
  return undefined;
}

export function stageCompareHref(leftId: string, rightId: string, start: number) {
  return "/compare?" + new URLSearchParams({ stage: leftId, compare: rightId, t: String(start) });
}
