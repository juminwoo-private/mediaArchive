import covers from "./music-chart-covers.json";

export interface ChartCover {
  image: string;
  source: string;
  credit: string;
}

const indexedCovers: Record<string, ChartCover> = covers;

export function verifiedChartCover(title: string, artist: string) {
  return indexedCovers[title + "\n" + artist];
}

const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export async function findCatalogCover(title: string, artist: string): Promise<ChartCover | null | undefined> {
  if (title.length > 120 || artist.length > 150) return null;
  const credits = artist.split(",").map(name =>
    [name.replace(/\([^)]*\)/g, ""), ...Array.from(name.matchAll(/\(([^)]*)\)/g), match => match[1])]
      .map(normalized).filter(Boolean));
  if (credits.length > 2 || credits.some(credit => !credit.length)) return null;
  const primary = artist.split(",")[0];
  const alias = primary.match(/\(([^)]*)\)/)?.[1] ?? primary;
  const clean = title.split(/\s*\((?:feat\.?|prod\.?)\b/i)[0];
  const trackNames = new Set([clean, ...Array.from(clean.matchAll(/\(([^)]*)\)/g), match => match[1])].map(normalized));
  const query = new URLSearchParams({ term: clean + " " + alias, country: "us", media: "music", entity: "song", limit: "10" });
  try {
    const response = await fetch("https://itunes.apple.com/search?" + query, {
      cache: "no-store", signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) return undefined;
    const { results } = await response.json() as {
      results: { trackName?: string; artistName?: string; artworkUrl100?: string; trackViewUrl?: string }[];
    };
    if (!Array.isArray(results)) return undefined;
    for (const row of results) {
      if (!row.trackName || !row.artistName || !trackNames.has(normalized(row.trackName))) continue;
      const catalogArtists = new Set(row.artistName.split(/\s*(?:&|,|\band\b)\s*/i).map(normalized));
      if (!credits.every(group => group.some(name => catalogArtists.has(name)))) continue;
      const image = row.artworkUrl100;
      const source = row.trackViewUrl;
      if (!image || !/^https:\/\/is[1-5]-ssl\.mzstatic\.com\/image\/thumb\/.*\/100x100bb\.jpg$/.test(image)
          || !source?.startsWith("https://music.apple.com/")) continue;
      return { image: image.replace(/\/100x100bb\.jpg$/, "/900x900bb.jpg"), source, credit: "Apple Music" };
    }
    return null;
  } catch {
    // Leave the lookup pending so a later refresh can retry it.
    return undefined;
  }
}
